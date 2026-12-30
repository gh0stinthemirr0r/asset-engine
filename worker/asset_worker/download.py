"""Model downloader. Reads one JSON job from stdin, downloads each source
with ``snapshot_download`` (resumable), and reports byte-accurate progress
by watching the expected blobs in the Hugging Face cache.

Output lines (stdout): ``{"event": "plan"|"progress"|"done"|"error", "data": {...}}``.
"""

from __future__ import annotations

import json
import logging
import os
import re
import sys
import threading
import time
from pathlib import Path, PurePosixPath
from typing import Any, Callable

from .protocol import setup_logging

log = logging.getLogger("asset_worker.download")


def emit(event: str, data: dict[str, Any]) -> None:
    sys.stdout.write(json.dumps({"event": event, "data": data}) + "\n")
    sys.stdout.flush()


_SHARD = re.compile(r"(.+)-\d{5}-of-\d{5}\.safetensors$")


def _superseded_weights(names: set[str], read_index: Callable[[str], dict]) -> set[str]:
    """Ignore extra copies when the repository contains multiple shard layouts.

    LTX-2.5 publishes both 4- and 8-shard transformers and two copies of the
    connectors. Use the exact files in the revision's own safetensors index.
    """
    groups: dict[str, set[str]] = {}
    for name in names:
        match = _SHARD.fullmatch(name)
        if match:
            groups.setdefault(match[1], set()).add(name)
    skip = set()
    for base, shards in groups.items():
        weight = base + ".safetensors"
        index = weight + ".index.json"
        layouts = {name.rsplit("-of-", 1)[1] for name in shards}
        if index not in names or (len(layouts) == 1 and weight not in names):
            continue
        directory = PurePosixPath(index).parent
        referenced = {str(directory / f) for f in read_index(index)["weight_map"].values()}
        if not referenced or not referenced <= shards:
            raise ValueError(f"Invalid or incomplete shard set for {index}. Check catalog file filters.")
        skip.update((shards | ({weight} & names)) - referenced)
    return skip


def _expected_files(api: Any, src: dict[str, Any]) -> list[dict[str, Any]]:
    from huggingface_hub import hf_hub_download
    from huggingface_hub.utils import filter_repo_objects

    info = api.model_info(src["repo"], revision=src.get("revision"), files_metadata=True)
    # Use one immutable revision for planning, manifest reads and transfer.
    src["revision"] = info.sha or src.get("revision")
    siblings = list(info.siblings or [])
    selected = list(
        filter_repo_objects(
            siblings,
            allow_patterns=src.get("allow") or None,
            ignore_patterns=src.get("ignore") or None,
            key=lambda s: s.rfilename,
        )
    )
    if not selected:
        raise ValueError(f"No files matched the catalog filters for {src['repo']}.")

    def read_index(filename: str) -> dict:
        path = hf_hub_download(repo_id=src["repo"], revision=src["revision"], filename=filename)
        return json.loads(Path(path).read_text(encoding="utf-8"))

    skip = _superseded_weights({s.rfilename for s in selected}, read_index)
    if skip:
        src["ignore"] = [*(src.get("ignore") or []), *sorted(skip)]
        log.info("skipping %d superseded weight files for %s", len(skip), src["repo"])
    files = []
    for s in selected:
        if s.rfilename in skip:
            continue
        lfs = getattr(s, "lfs", None)
        sha = None
        if lfs is not None:
            sha = lfs.get("sha256") if isinstance(lfs, dict) else getattr(lfs, "sha256", None)
        files.append({"name": s.rfilename, "size": int(s.size or 0), "blob": sha or getattr(s, "blob_id", None)})
    return files


class _Tracker:
    """Byte counters fed by huggingface_hub's own transfer callbacks.

    ``snapshot_download`` (hub ≥ 1.x) aggregates every file into two bars built
    from ``tqdm_class``: "Downloading bytes" (network) and "Reconstructing"
    (bytes written). Xet writes files in bursts, so these counters are far
    smoother and more accurate than watching file sizes on disk."""

    lock = threading.Lock()
    transfer = 0
    reconstruct = 0
    files = 0

    @classmethod
    def reset(cls) -> None:
        with cls.lock:
            cls.transfer = cls.reconstruct = cls.files = 0


def _make_tqdm_class() -> Any:
    from huggingface_hub.utils import tqdm as hf_tqdm

    class TrackingTqdm(hf_tqdm):  # type: ignore[misc, valid-type]
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            desc = str(kwargs.get("desc") or "")
            self._kind = "transfer" if desc.startswith("Downloading bytes") else "reconstruct" if desc.startswith("Reconstruct") else "files" if desc.startswith("Fetching") else None
            super().__init__(*args, **kwargs)

        def update(self, n: Any = 1) -> Any:
            if self._kind and n:
                with _Tracker.lock:
                    setattr(_Tracker, self._kind, getattr(_Tracker, self._kind) + int(n))
            return super().update(n)

    return TrackingTqdm


def _clear_stale_partials(repo: str) -> int:
    """Xet never resumes a previous attempt's ``*.incomplete`` file; remove
    orphans so interrupted downloads don't silently eat disk space."""
    freed = 0
    blobs = _repo_cache_dir(repo) / "blobs"
    for p in blobs.glob("*.incomplete") if blobs.is_dir() else []:
        try:
            size = p.stat().st_size
            p.unlink()
            freed += size
        except OSError:
            pass  # still held by another process
    return freed


def _repo_cache_dir(repo: str) -> Path:
    from huggingface_hub import constants

    return Path(constants.HF_HUB_CACHE) / ("models--" + repo.replace("/", "--"))


class Progress(threading.Thread):
    def __init__(self, plan: list[tuple[str, list[dict[str, Any]]]]):
        super().__init__(daemon=True)
        self.plan = plan
        self.total = sum(f["size"] for _, files in plan for f in files)
        self.files_total = sum(len(files) for _, files in plan)
        self.stop_flag = threading.Event()
        self.message = ""

    def measure(self) -> tuple[int, int]:
        done_bytes = 0
        done_files = 0
        for repo, files in self.plan:
            blobs = _repo_cache_dir(repo) / "blobs"
            for f in files:
                if not f["blob"]:
                    continue
                p = blobs / f["blob"]
                try:
                    if p.is_file():
                        done_bytes += f["size"]
                        done_files += 1
                        continue
                except OSError:
                    pass
                # huggingface_hub names partials `<sha>.incomplete` or, in newer
                # releases, `<sha>.<suffix>.incomplete`. os.stat opens a handle,
                # so it reports live sizes even where directory listings lag.
                partial = 0
                for inc in blobs.glob(f["blob"] + "*.incomplete"):
                    try:
                        partial = max(partial, inc.stat().st_size)
                    except OSError:
                        pass
                done_bytes += min(partial, f["size"])
        return done_bytes, done_files

    def run(self) -> None:
        # Bytes already complete before this run, then live counters on top.
        baseline, base_files = self.measure()
        while not self.stop_flag.wait(0.75):
            with _Tracker.lock:
                live = max(_Tracker.transfer, _Tracker.reconstruct)
                files = _Tracker.files
            if live > 0:
                b, n = min(self.total, baseline + live), min(self.files_total, base_files + files)
            else:
                b, n = self.measure()  # older huggingface_hub without aggregated bars
            emit("progress", {"downloadedBytes": b, "totalBytes": self.total, "filesDone": n, "filesTotal": self.files_total, "message": self.message})


def run() -> int:
    # More parallel Xet chunk fetches; saturates fast links (must precede import).
    os.environ.setdefault("HF_XET_HIGH_PERFORMANCE", "1")
    setup_logging()
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpx2").setLevel(logging.WARNING)
    try:
        job = json.loads(sys.stdin.readline())
    except Exception as e:
        emit("error", {"code": "BAD_INPUT", "message": f"invalid download job: {e}"})
        return 2

    try:
        from huggingface_hub import HfApi, snapshot_download
        from huggingface_hub.utils import GatedRepoError, HfHubHTTPError, RepositoryNotFoundError
    except ImportError as e:
        emit("error", {"code": "RUNTIME_INCOMPLETE", "message": f"huggingface_hub missing: {e}"})
        return 2

    api = HfApi()
    sources = job.get("sources") or []
    current_repo = None
    try:
        plan = []
        for src in sources:
            current_repo = src["repo"]
            plan.append((src["repo"], _expected_files(api, src)))
            freed = _clear_stale_partials(src["repo"])
            if freed:
                log.info("removed %.2f GB of stale partial downloads for %s", freed / 1e9, src["repo"])
        try:
            tqdm_class = _make_tqdm_class()
        except Exception as e:  # pragma: no cover - very old huggingface_hub
            log.info("byte-level progress unavailable (%s); falling back to file sizes", e)
            tqdm_class = None
        _Tracker.reset()
        progress = Progress(plan)
        emit("plan", {"totalBytes": progress.total, "filesTotal": progress.files_total, "downloadedBytes": progress.measure()[0]})
        progress.start()

        paths: dict[str, str] = {}
        for src in sources:
            current_repo = src["repo"]
            progress.message = f"Downloading {src['repo']}"
            log.info("downloading %s (allow=%s ignore=%s)", src["repo"], src.get("allow"), src.get("ignore"))
            kwargs: dict[str, Any] = dict(
                repo_id=src["repo"],
                revision=src.get("revision"),
                allow_patterns=src.get("allow") or None,
                ignore_patterns=src.get("ignore") or None,
                max_workers=8,
            )
            if tqdm_class is not None:
                kwargs["tqdm_class"] = tqdm_class
            path = snapshot_download(**kwargs)
            paths[src["role"]] = str(Path(path))
        progress.stop_flag.set()
        b, n = progress.measure()
        emit("progress", {"downloadedBytes": max(b, progress.total), "totalBytes": progress.total, "filesDone": progress.files_total, "filesTotal": progress.files_total})
        emit("done", {"paths": paths})
        return 0
    except GatedRepoError:
        emit(
            "error",
            {
                "code": "GATED",
                "message": f"{current_repo} is gated. Open https://huggingface.co/{current_repo}, accept the license, "
                "and make sure your token has read access to gated repos.",
            },
        )
    except RepositoryNotFoundError:
        emit("error", {"code": "AUTH", "message": f"{current_repo} was not found or your token lacks access."})
    except HfHubHTTPError as e:
        status = getattr(getattr(e, "response", None), "status_code", None)
        code = "AUTH" if status in (401, 403) else "NETWORK"
        emit("error", {"code": code, "message": f"Hugging Face returned an error for {current_repo}: {e}"})
    except (KeyError, ValueError) as e:
        emit("error", {"code": "CATALOG_ERROR", "message": f"Cannot plan the snapshot for {current_repo}: {e}"})
    except OSError as e:
        code = "DISK_FULL" if getattr(e, "errno", None) == 28 or "space" in str(e).lower() else "IO"
        emit("error", {"code": code, "message": f"Filesystem error: {e}"})
    except Exception as e:  # network timeouts, xet errors, …
        emit("error", {"code": "NETWORK", "message": f"{type(e).__name__}: {e}"})
    return 1
