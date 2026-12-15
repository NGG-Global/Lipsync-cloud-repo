#!/usr/bin/env python3
"""Build out/kaggle/laila_lipsync_bundle.zip: everything the Kaggle notebook needs to generate the clips on a GPU.

Contains code, configuration, the timeline, the character images and the audio master (about 40 MB).
No model weights (the notebook downloads them) and no generated clips.
"""
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
INCLUDE = ["setup.sh", "requirements-inference.txt", "timeline.json", "patches", "config",
           "tools/download_weights.py", "tools/production", "public/characters", "public/Laila_Lavan_1000.mp3"]


def main():
    out = ROOT / "out" / "kaggle" / "laila_lipsync_bundle.zip"
    out.parent.mkdir(parents=True, exist_ok=True)
    n = 0
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for item in INCLUDE:
            p = ROOT / item
            if not p.exists():
                sys.exit(f"missing: {item}")
            files = [p] if p.is_file() else sorted(f for f in p.rglob("*") if f.is_file() and "__pycache__" not in f.parts)
            for f in files:
                z.write(f, Path("laila_lipsync") / f.relative_to(ROOT))
                n += 1
    print(f"{out.relative_to(ROOT)}: {n} files, {out.stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
