"""Error taxonomy shared with the Rust side (see ``AppError::Worker``)."""

from __future__ import annotations

import traceback
from typing import Any


class WorkerError(Exception):
    def __init__(self, code: str, message: str, detail: str | None = None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.detail = detail

    def to_wire(self) -> dict[str, Any]:
        return {"code": self.code, "message": self.message, "detail": self.detail}


class Cancelled(Exception):
    """Raised from step callbacks to abort a running pipeline immediately."""


_OOM_MARKERS = (
    "out of memory",
    "cublas_status_alloc_failed",
    "cudnn_status_alloc_failed",
    "cuda error: out of memory",
    "allocation on device",
    "not enough memory",
)


def is_oom(exc: BaseException) -> bool:
    try:
        import torch

        if isinstance(exc, torch.cuda.OutOfMemoryError):
            return True
    except Exception:  # pragma: no cover - torch missing
        pass
    text = f"{type(exc).__name__}: {exc}".lower()
    return any(m in text for m in _OOM_MARKERS)


def classify(exc: BaseException) -> WorkerError:
    if isinstance(exc, WorkerError):
        return exc
    detail = "".join(traceback.format_exception(type(exc), exc, exc.__traceback__))[-8000:]
    if isinstance(exc, Cancelled):
        return WorkerError("CANCELLED", "Cancelled")
    if is_oom(exc):
        return WorkerError(
            "OOM",
            "The GPU ran out of memory. Asset Engine will retry with a lower-VRAM strategy.",
            detail,
        )
    if isinstance(exc, FileNotFoundError):
        return WorkerError("FILE_NOT_FOUND", str(exc), detail)
    if isinstance(exc, ImportError):
        return WorkerError(
            "RUNTIME_INCOMPLETE",
            f"A required package is missing or outdated ({exc}). Repair the runtime in Settings › Runtime.",
            detail,
        )
    if isinstance(exc, (ValueError, TypeError)) and "pipeline" in detail.lower():
        return WorkerError("PIPELINE_ERROR", f"{type(exc).__name__}: {exc}", detail)
    return WorkerError("WORKER_ERROR", f"{type(exc).__name__}: {exc}", detail)
