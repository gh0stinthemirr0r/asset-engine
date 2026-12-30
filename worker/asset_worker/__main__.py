"""Entry point: ``python -m asset_worker {serve|doctor|download|util}``."""

from __future__ import annotations

import os
import sys


def _pin_gpu() -> None:
    # Must happen before torch initialises CUDA. Afterwards the selected GPU
    # is always ``cuda:0`` inside the worker.
    idx = os.environ.get("ASSET_ENGINE_GPU_INDEX")
    if idx and "CUDA_VISIBLE_DEVICES" not in os.environ:
        os.environ["CUDA_VISIBLE_DEVICES"] = idx


def main(argv: list[str]) -> int:
    if not argv:
        print("usage: python -m asset_worker {serve|doctor|download|util}", file=sys.stderr)
        return 2
    cmd, rest = argv[0], argv[1:]
    _pin_gpu()
    if cmd == "serve":
        from .server import serve

        return serve()
    if cmd == "doctor":
        from .doctor import run

        return run()
    if cmd == "download":
        from .download import run

        return run()
    if cmd == "util":
        from .util import run

        return run(rest)
    print(f"unknown command: {cmd}", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
