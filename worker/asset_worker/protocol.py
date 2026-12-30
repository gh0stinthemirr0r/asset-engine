"""Wire protocol helpers.

stdout is reserved exclusively for JSON messages. ``install_channel`` dups the
real stdout and then points file descriptor 1 at stderr, so stray ``print``
calls or C-extension output cannot corrupt the protocol stream.
"""

from __future__ import annotations

import json
import logging
import os
import sys
import threading
from pathlib import Path
from typing import Any, TextIO

_lock = threading.Lock()
_out: TextIO | None = None


def install_channel() -> None:
    global _out
    if _out is not None:
        return
    sys.stdout.flush()
    fd = os.dup(1)
    _out = os.fdopen(fd, "w", encoding="utf-8", buffering=1, newline="\n")
    os.dup2(2, 1)
    sys.stdout = sys.stderr


def _default(o: Any) -> Any:
    if isinstance(o, Path):
        return str(o)
    if hasattr(o, "item"):
        return o.item()
    if isinstance(o, (set, tuple)):
        return list(o)
    return str(o)


def send(message: dict[str, Any]) -> None:
    line = json.dumps(message, ensure_ascii=False, default=_default)
    out = _out or sys.__stdout__
    with _lock:
        out.write(line + "\n")
        out.flush()


def event(name: str, data: dict[str, Any] | None = None) -> None:
    send({"event": name, "data": data or {}})


def respond(request_id: str | None, result: Any = None, error: dict[str, Any] | None = None) -> None:
    if request_id is None:
        return
    if error is not None:
        send({"id": request_id, "error": error})
    else:
        send({"id": request_id, "result": result})


def setup_logging(level: int = logging.INFO) -> None:
    handler = logging.StreamHandler(sys.stderr)
    handler.setFormatter(logging.Formatter("%(levelname)s | %(name)s: %(message)s"))
    root = logging.getLogger()
    root.handlers[:] = [handler]
    root.setLevel(level)
    for noisy in ("urllib3", "httpx", "httpcore", "filelock", "PIL"):
        logging.getLogger(noisy).setLevel(logging.WARNING)
