"""ACE-Step 1.5 adapter (MIT): text-to-music with sung lyrics, cover and
repaint through diffusers' ``AceStepPipeline``.

Every musical control maps to a native pipeline argument: lyrics, vocal
language, BPM, key/scale, time signature, flow ``shift``, CFG interval
(SFT checkpoints) and the source-audio tasks."""

from __future__ import annotations

import logging
from typing import Any

from .. import media, memory
from ..context import JobContext
from ..errors import WorkerError
from .base import AudioAdapter, cpu_generator, filter_kwargs, style_caption

log = logging.getLogger("asset_worker.acestep")

_TASKS = {"t2m": "text2music", "cover": "cover", "repaint": "repaint"}


class AceStepAdapter(AudioAdapter):
    def __init__(self, spec: dict[str, Any], plan: dict[str, Any]):
        super().__init__(spec, plan)
        self.pipe: Any = None

    def load(self, ctx: JobContext) -> None:
        import torch

        try:
            from diffusers import AceStepPipeline
        except ImportError as e:
            raise WorkerError("RUNTIME_INCOMPLETE", "This diffusers build has no AceStepPipeline; repair the runtime with diffusers from git.") from e
        ctx.stage("loading model", message=f"Loading {self.name}")
        self.pipe = AceStepPipeline.from_pretrained(self.path("base"), torch_dtype=torch.bfloat16)
        self.pipe.set_progress_bar_config(disable=True)
        memory.apply_plan(self.pipe, self.plan)

    def unload(self) -> None:
        memory.release_pipeline(self.pipe)
        self.pipe = None

    def render_audio(self, req: dict[str, Any], seed: int, ctx: JobContext, state: dict[str, Any]) -> tuple[Any, int]:
        import torch

        m = req.get("music") or {}
        task = _TASKS.get(req.get("task") or "t2m")
        if task is None:
            raise WorkerError("UNSUPPORTED", f"{self.name} can't run task {req.get('task')!r}")
        rate = int(getattr(self.pipe, "sample_rate", 48000))
        memory.configure_vae(self.pipe, bool(self.plan.get("vaeTiling")))
        steps = int(req["steps"])
        if m.get("song") and task in ("text2music", "repaint"):
            return self._render_song(req, m, seed, ctx, rate, steps)

        kwargs: dict[str, Any] = {
            "prompt": style_caption(req),
            "lyrics": "[Instrumental]" if m.get("instrumental") else (m.get("lyrics") or ""),
            "audio_duration": float(req.get("audioSeconds") or 60.0),
            "vocal_language": m.get("vocalLanguage") or "en",
            "num_inference_steps": steps,
            "guidance_scale": float(req.get("guidance") or 1.0),
            "generator": cpu_generator(seed),
            "output_type": "pt",
            "task_type": task,
            "callback_on_step_end": ctx.step_callback(steps),
        }
        if m.get("shift"):
            kwargs["shift"] = float(m["shift"])
        if m.get("bpm"):
            kwargs["bpm"] = int(m["bpm"])
        if m.get("keyscale"):
            kwargs["keyscale"] = m["keyscale"]
        if m.get("timeSignature"):
            kwargs["timesignature"] = str(m["timeSignature"])
        if m.get("cfgInterval"):
            kwargs["cfg_interval_start"], kwargs["cfg_interval_end"] = (float(x) for x in m["cfgInterval"])

        if task in ("cover", "repaint"):
            source = m.get("sourceAudio")
            if not source:
                raise WorkerError("BAD_INPUT", "A source track is required for cover and repaint")
            ctx.stage("preparing", message="Decoding the source track")
            src = torch.from_numpy(media.load_audio(source, rate))
            kwargs["src_audio"] = src
            kwargs["audio_duration"] = src.shape[-1] / rate  # keep the source length
            if task == "repaint":
                end = min(float(m.get("repaintEnd") or 0) or kwargs["audio_duration"], kwargs["audio_duration"])
                kwargs["repainting_start"] = max(0.0, float(m.get("repaintStart") or 0.0))
                kwargs["repainting_end"] = end
            else:
                kwargs["audio_cover_strength"] = float(m.get("coverStrength") if m.get("coverStrength") is not None else 1.0)

        kwargs = filter_kwargs(self.pipe.__call__, kwargs)
        with torch.inference_mode():
            out = self.pipe(**kwargs)
        audio = out.audios[0] if hasattr(out, "audios") else out[0]
        return audio, rate

    def _render_song(self, req: dict[str, Any], m: dict[str, Any], seed: int, ctx: JobContext, rate: int, steps: int) -> tuple[Any, int]:
        """Advanced mode: one full-song pass from the planned caption and
        section-tagged lyrics, then a repaint pass over each directed section's
        exact window with that section's caption, tempo and meter. Everything
        outside a window is kept, so passes refine without re-rolling the song."""
        import torch

        song = m["song"]
        passes = song.get("passes") or []
        sections = song.get("sections") or []
        common: dict[str, Any] = {
            "lyrics": m.get("lyrics") or "[Instrumental]",
            "vocal_language": m.get("vocalLanguage") or "en",
            "num_inference_steps": steps,
            "guidance_scale": float(req.get("guidance") or 1.0),
            "output_type": "pt",
        }
        if m.get("shift"):
            common["shift"] = float(m["shift"])
        if m.get("cfgInterval"):
            common["cfg_interval_start"], common["cfg_interval_end"] = (float(x) for x in m["cfgInterval"])
        if m.get("keyscale"):
            common["keyscale"] = m["keyscale"]

        def run(kwargs: dict[str, Any]) -> Any:
            kwargs = filter_kwargs(self.pipe.__call__, {**common, **kwargs, "callback_on_step_end": ctx.step_callback(steps)})
            with torch.inference_mode():
                out = self.pipe(**kwargs)
            audio = out.audios[0] if hasattr(out, "audios") else out[0]
            return audio.detach().float().cpu()

        source = m.get("sourceAudio")
        if source:
            # Regenerate a section of an existing render: no full pass.
            ctx.stage("preparing", message="Decoding the song")
            audio = torch.from_numpy(media.load_audio(source, rate))
            offset = 0
        else:
            ctx.stage("denoising", message=f"Pass 1/{1 + len(passes)}: full song ({len(sections)} sections)")
            full: dict[str, Any] = {
                "prompt": m.get("caption") or req.get("prompt") or "",
                "audio_duration": float(req.get("audioSeconds") or 60.0),
                "task_type": "text2music",
                "generator": cpu_generator(seed),
            }
            if m.get("bpm"):
                full["bpm"] = int(m["bpm"])
            if m.get("timeSignature"):
                full["timesignature"] = str(m["timeSignature"])
            audio = run(full)
            offset = 1
        total = offset + len(passes)

        for n, p in enumerate(passes):
            i = n + offset
            if i > 0:
                ctx.end_denoise()
                ctx.begin_unit(ctx.item, i)
            name = sections[p["section"]]["name"] if p.get("section") is not None and p["section"] < len(sections) else f"section {i}"
            ctx.stage("denoising", message=f"Pass {i + 1}/{total}: {name}")
            length = audio.shape[-1] / rate
            kw: dict[str, Any] = {
                "prompt": p["caption"],
                "audio_duration": length,
                "task_type": "repaint",
                "src_audio": audio,
                "repainting_start": max(0.0, float(p["start"])),
                "repainting_end": min(float(p["end"]), length),
                "generator": cpu_generator(seed + 1009 * (n + 1)),
            }
            if p.get("bpm"):
                kw["bpm"] = int(p["bpm"])
            if p.get("timeSignature"):
                kw["timesignature"] = str(p["timeSignature"])
            log.info("song pass %d/%d: %s %.2f–%.2f s", i + 1, total, name, kw["repainting_start"], kw["repainting_end"])
            fresh = run(kw)
            # Keep everything outside the window sample-identical.
            spliced = media.splice_window(audio.numpy(), fresh.numpy(), rate, kw["repainting_start"], kw["repainting_end"])
            audio = torch.from_numpy(spliced)
        return audio, rate

