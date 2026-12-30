"""Small GPU-free utilities invoked by the app as one-shot processes."""

from __future__ import annotations

import argparse
import json
from pathlib import Path


def run(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="asset_worker util")
    sub = parser.add_subparsers(dest="cmd", required=True)
    ef = sub.add_parser("extract-frame")
    ef.add_argument("--video", required=True)
    ef.add_argument("--at", default="last")
    ef.add_argument("--out", required=True)
    sub.add_parser("whoami")
    pv = sub.add_parser("probe")
    pv.add_argument("--video", required=True)
    mx = sub.add_parser("mux-audio")
    mx.add_argument("--video", required=True)
    mx.add_argument("--audio", required=True)
    mx.add_argument("--out", required=True)
    mx.add_argument("--volume", type=float, default=1.0)
    mx.add_argument("--fade", type=float, default=2.0)
    cv = sub.add_parser("convert")
    cv.add_argument("--src", required=True)
    cv.add_argument("--dst", required=True)
    args = parser.parse_args(argv)

    try:
        if args.cmd == "extract-frame":
            from .media import extract_frame

            path = extract_frame(args.video, args.at, Path(args.out))
            print(json.dumps({"path": str(path)}))
        elif args.cmd == "mux-audio":
            from .media import mux_soundtrack

            path = mux_soundtrack(args.video, args.audio, Path(args.out), args.volume, args.fade)
            print(json.dumps({"path": str(path)}))
        elif args.cmd == "convert":
            from .media import convert_file

            path = convert_file(args.src, Path(args.dst))
            print(json.dumps({"path": str(path)}))
        elif args.cmd == "probe":
            from .media import probe_video

            print(json.dumps(probe_video(args.video)))
        elif args.cmd == "whoami":
            from huggingface_hub import HfApi

            info = HfApi().whoami()
            orgs = [o.get("name") for o in info.get("orgs", []) if isinstance(o, dict)]
            print(json.dumps({"name": info.get("name"), "fullname": info.get("fullname"), "orgs": orgs}))
        return 0
    except Exception as e:
        print(json.dumps({"error": f"{type(e).__name__}: {e}"}))
        return 1
