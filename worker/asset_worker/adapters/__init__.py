"""Adapter registry. Adapters are imported lazily so a broken optional
dependency for one model family never prevents the others from loading."""

from __future__ import annotations

from typing import Any

from ..errors import WorkerError


def create_adapter(spec: dict[str, Any], plan: dict[str, Any], simulation: bool) -> Any:
    name = spec.get("adapter")
    if simulation:
        from .mock import MockAudioAdapter, MockImageAdapter, MockVideoAdapter

        kind = spec.get("kind")
        return {"video": MockVideoAdapter, "audio": MockAudioAdapter}.get(kind, MockImageAdapter)(spec, plan)
    if name == "wan22":
        from .wan import WanAdapter

        return WanAdapter(spec, plan)
    if name == "flux2":
        from .flux2 import Flux2Adapter

        return Flux2Adapter(spec, plan)
    if name in {"sd15", "sdxl"}:
        from .stable_diffusion import StableDiffusionAdapter

        return StableDiffusionAdapter(spec, plan)
    if name in {"kokoro", "vits"}:
        from .voice import VoiceAdapter

        return VoiceAdapter(spec, plan)
    if name in {"stable_audio", "audioldm", "audioldm2"}:
        from .sound import SoundAdapter

        return SoundAdapter(spec, plan)
    if name == "musicgen":
        from .musicgen import MusicGenAdapter

        return MusicGenAdapter(spec, plan)
    if name == "acestep":
        from .acestep import AceStepAdapter

        return AceStepAdapter(spec, plan)
    if name == "minimax_music3":
        from .minimax_music3 import MiniMaxMusic3Adapter

        return MiniMaxMusic3Adapter(spec, plan)
    if name == "ltx2":
        from .ltx2 import LTX2Adapter

        return LTX2Adapter(spec, plan)
    if name == "flux3":
        from .flux3 import Flux3Adapter

        return Flux3Adapter(spec, plan)
    raise WorkerError("UNKNOWN_ADAPTER", f"No adapter named {name!r}. Check models.override.json.")
