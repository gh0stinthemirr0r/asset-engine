"""Long-lived RPC server.

A reader thread parses stdin. ``cancel`` and ``ping`` are handled
immediately on that thread, so they work while a render is in progress.
Everything else is queued to the main thread, which owns CUDA. EOF on stdin
means the parent died, so we hard-exit to release VRAM at once."""

from __future__ import annotations

import json
import logging
import os
import platform
import queue
import sys
import threading
import time
from typing import Any

from . import __version__, memory, protocol
from .adapters import create_adapter
from .context import JobContext
from .errors import Cancelled, WorkerError, classify

log = logging.getLogger("asset_worker")

SIMULATION = os.environ.get("ASSET_ENGINE_SIMULATION") == "1"


class ModelManager:
    """Keeps at most one model resident; switching models frees the old one first."""

    def __init__(self) -> None:
        self.adapter: Any = None
        self.key: tuple | None = None

    @staticmethod
    def _key(spec: dict[str, Any], plan: dict[str, Any]) -> tuple:
        paths = tuple(sorted((spec.get("paths") or {}).items()))
        # Releasing the old allocator pool matters when stepping down to a
        # smaller VRAM profile even if the offload strategy stays the same.
        return (spec.get("id"), spec.get("adapter"), plan.get("level"), bool(plan.get("fp8")),
                plan.get("budgetGb"), plan.get("pinMemory"), paths, SIMULATION)

    def get(self, spec: dict[str, Any], plan: dict[str, Any], ctx: JobContext) -> Any:
        key = self._key(spec, plan)
        if self.adapter is not None and self.key == key:
            self.adapter.plan.update(plan)  # per-call toggles such as VAE tiling
            return self.adapter
        self.unload()
        model_id = spec.get("id")
        protocol.event("model", {"state": "loading", "modelId": model_id, "level": plan.get("level")})
        t0 = time.perf_counter()
        adapter = create_adapter(spec, dict(plan), SIMULATION)
        try:
            adapter.load(ctx)
        except BaseException:
            try:
                adapter.unload()
            finally:
                memory.cleanup()
                protocol.event("model", {"state": "unloaded", "modelId": None})
            raise
        ctx.load_seconds = time.perf_counter() - t0
        self.adapter, self.key = adapter, key
        log.info("loaded %s (%s) in %.1fs", model_id, plan.get("level"), ctx.load_seconds)
        protocol.event(
            "model",
            {"state": "loaded", "modelId": model_id, "level": plan.get("level"), "seconds": round(ctx.load_seconds, 2), **memory.stats()},
        )
        return adapter

    def unload(self) -> None:
        if self.adapter is None:
            return
        model_id = self.key[0] if self.key else None
        try:
            self.adapter.unload()
        except Exception as e:  # pragma: no cover
            log.warning("error while unloading %s: %s", model_id, e)
        self.adapter = None
        self.key = None
        memory.cleanup()
        log.info("unloaded %s", model_id)
        protocol.event("model", {"state": "unloaded", "modelId": model_id, **memory.stats()})


class Server:
    def __init__(self) -> None:
        self.inbox: "queue.Queue[dict[str, Any]]" = queue.Queue()
        self.models = ModelManager()
        self.cancels: dict[str, threading.Event] = {}
        self.cancel_lock = threading.Lock()
        self.current_job: str | None = None

    def cancel_event(self, job_id: str) -> threading.Event:
        with self.cancel_lock:
            return self.cancels.setdefault(job_id, threading.Event())

    # ── stdin reader thread ─────────────────────────────────────────────
    def reader(self) -> None:
        stdin = sys.stdin
        try:
            stdin.reconfigure(encoding="utf-8")  # type: ignore[attr-defined]
        except Exception:
            pass
        for line in stdin:
            line = line.strip()
            if not line:
                continue
            try:
                msg = json.loads(line)
            except json.JSONDecodeError:
                log.warning("ignoring malformed message: %.200s", line)
                continue
            method = msg.get("method")
            if method == "cancel":
                job_id = (msg.get("params") or {}).get("jobId")
                if job_id:
                    self.cancel_event(job_id).set()
                    log.info("cancel requested for %s", job_id)
                protocol.respond(msg.get("id"), {"ok": True})
                continue
            if method == "ping":
                protocol.respond(msg.get("id"), {"ok": True, "busy": self.current_job, "memory": memory.stats()})
                continue
            self.inbox.put(msg)
        log.info("stdin closed; parent is gone, exiting")
        os._exit(0)

    # ── main loop ───────────────────────────────────────────────────────
    def run(self) -> int:
        # Windows can block NumPy's native module initialization behind an
        # active read on stdin. Load it before the RPC reader acquires that
        # handle. In simulation there is no torch import to do this for us.
        import numpy  # noqa: F401

        threading.Thread(target=self.reader, name="stdin-reader", daemon=True).start()
        protocol.event("ready", self.info())
        while True:
            msg = self.inbox.get()
            self.handle(msg)

    def info(self) -> dict[str, Any]:
        data: dict[str, Any] = {
            "version": __version__,
            "python": platform.python_version(),
            "pid": os.getpid(),
            "simulation": SIMULATION,
        }
        try:
            import torch

            data["torch"] = torch.__version__
            data["cuda"] = torch.version.cuda
            if torch.cuda.is_available():
                props = torch.cuda.get_device_properties(0)
                data["device"] = props.name
                data["vramTotalGb"] = round(props.total_memory / 1024**3, 2)
        except Exception as e:
            data["torchError"] = str(e)
        return data

    def handle(self, msg: dict[str, Any]) -> None:
        rid = msg.get("id")
        method = msg.get("method")
        params = msg.get("params") or {}
        try:
            if method == "generate":
                result = self.generate(params)
            elif method == "unload":
                self.models.unload()
                result = {"ok": True, **memory.stats()}
            elif method == "status":
                result = {"loaded": self.models.key[0] if self.models.key else None, **memory.stats(), **self.info()}
            elif method == "shutdown":
                protocol.respond(rid, {"ok": True})
                self.models.unload()
                os._exit(0)
            else:
                raise WorkerError("UNKNOWN_METHOD", f"unknown method {method!r}")
            protocol.respond(rid, result)
        except BaseException as exc:  # noqa: BLE001 - must never crash the loop
            if isinstance(exc, (KeyboardInterrupt, SystemExit)):
                raise
            err = classify(exc)
            level = logging.INFO if err.code == "CANCELLED" else logging.ERROR
            log.log(level, "%s failed: %s", method, err.message)
            if err.detail and err.code not in ("CANCELLED",):
                log.debug(err.detail)
            if err.code == "OOM":
                # Hooks may be half-applied after an OOM; start clean next time.
                self.models.unload()
            memory.cleanup()
            protocol.respond(rid, error=err.to_wire())

    def generate(self, p: dict[str, Any]) -> dict[str, Any]:
        job_id = p["jobId"]
        cancel = self.cancel_event(job_id)
        self.current_job = job_id
        frames_segments = int(p.get("segments") or 1)
        ctx = JobContext(job_id, cancel, items=int(p.get("count") or 1), segments=frames_segments, steps=int(p.get("steps") or 1))
        t0 = time.perf_counter()
        try:
            ctx.check()
            memory.enforce_budget((p.get("plan") or {}).get("budgetGb"))
            memory.reset_peak()
            ctx.stage("loading model", message=f"Preparing {p['model'].get('name', '')}")
            adapter = self.models.get(p["model"], p["plan"], ctx)
            ctx.check()
            outputs = adapter.generate(p, ctx)
            stats = memory.stats()
            ctx.stage("finalizing", fraction=1.0)
            return {
                "outputs": outputs,
                "metrics": {
                    "peakVramGb": stats.get("peakGb"),
                    "loadSeconds": round(ctx.load_seconds, 3),
                    "denoiseSeconds": round(ctx.denoise_seconds, 3),
                    "decodeSeconds": round(sum(ctx.decode_seconds), 3),
                    "totalSeconds": round(time.perf_counter() - t0, 3),
                },
            }
        except Cancelled:
            raise
        finally:
            self.current_job = None
            with self.cancel_lock:
                self.cancels.pop(job_id, None)


def serve() -> int:
    protocol.install_channel()
    protocol.setup_logging(logging.DEBUG if os.environ.get("ASSET_ENGINE_DEBUG") else logging.INFO)
    try:
        import diffusers

        diffusers.utils.logging.disable_progress_bar()
        diffusers.utils.logging.set_verbosity_warning()
    except Exception:
        pass
    try:
        import transformers

        transformers.utils.logging.disable_progress_bar()
        transformers.utils.logging.set_verbosity_error()
    except Exception:
        pass
    if memory.has_cuda():
        import torch

        torch.backends.cuda.matmul.allow_tf32 = True
        torch.backends.cudnn.allow_tf32 = True
    log.info("worker %s ready (simulation=%s)", __version__, SIMULATION)
    return Server().run()
