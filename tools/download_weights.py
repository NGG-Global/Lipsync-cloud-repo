#!/usr/bin/env python3
"""Download the model weights MuseTalk v1.5 needs for inference.

Weights go into MuseTalk/models/ (the layout upstream expects). Hugging Face
downloads are pinned to a fixed commit and checked against their SHA-256, so
every install gets the same files. Files that already exist and pass the check
are skipped, so the script can be re-run safely.

Only inference weights are fetched. The MuseTalk v1.0 UNet and the SyncNet
checkpoint (training only) are left out on purpose.
"""
import hashlib
import shutil
import sys
from pathlib import Path

import requests
from huggingface_hub import hf_hub_download

ROOT = Path(__file__).resolve().parents[1]
MODELS = ROOT / "MuseTalk" / "models"

# (repo_id, pinned revision, file in repo, target dir under models/, sha256 or None)
HF_FILES = [
    ("TMElyralab/MuseTalk", "b32b9e5e6dcb70f4c9206ca35d094a6e9eec5975",
     "musetalkV15/unet.pth", "", "7ebf6c98c181e20838e4c0054e96e944ac60d5d692cc01db42839fe11b787007"),
    ("TMElyralab/MuseTalk", "b32b9e5e6dcb70f4c9206ca35d094a6e9eec5975",
     "musetalkV15/musetalk.json", "", None),
    ("stabilityai/sd-vae-ft-mse", "31f26fdeee1355a5c34592e401dd41e45d25a493",
     "config.json", "sd-vae", None),
    ("stabilityai/sd-vae-ft-mse", "31f26fdeee1355a5c34592e401dd41e45d25a493",
     "diffusion_pytorch_model.bin", "sd-vae", "1b4889b6b1d4ce7ae320a02dedaeff1780ad77d415ea0d744b476155c6377ddc"),
    ("openai/whisper-tiny", "169d4a4341b33bc18d8881c4b69c2e104e1cc0af",
     "config.json", "whisper", None),
    ("openai/whisper-tiny", "169d4a4341b33bc18d8881c4b69c2e104e1cc0af",
     "preprocessor_config.json", "whisper", None),
    ("openai/whisper-tiny", "169d4a4341b33bc18d8881c4b69c2e104e1cc0af",
     "pytorch_model.bin", "whisper", "9607f98a2b22d9e229ae43c52ecea79dcede9e0c5cfae67e8da6eda86d8aac1d"),
    ("yzd-v/DWPose", "1a7144101628d69ee7a3768d1ee3a094070dc388",
     "dw-ll_ucoco_384.pth", "dwpose", "0d9408b13cd863c4e95a149dd31232f88f2a12aa6cf8964ed74d7d97748c7a07"),
]

# Face-parsing weights, from the sources upstream's download_weights.sh uses.
# For the torchvision ResNet the file name carries the first 8 hex digits of its SHA-256.
RESNET18_URL = "https://download.pytorch.org/models/resnet18-5c106cde.pth"
RESNET18_SHA256_PREFIX = "5c106cde"
FACE_PARSE_GDRIVE_ID = "154JgKpzCPW82qINcVieuPH3fZ2e0P812"  # 79999_iter.pth (face-parsing.PyTorch)
FACE_PARSE_SHA256 = "468e13ca13a9b43cc0881a9f99083a430e9c0a38abd935431d1c28ee94b26567"  # measured on first verified download

# S3FD face detector. MuseTalk loads it through torch.hub on first use; fetching it here
# moves that download into setup instead of the first lipsync run.
S3FD_URL = "https://www.adrianbulat.com/downloads/python-fan/s3fd-619a316812.pth"


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def check(path: Path, expected: str | None = None, prefix: str | None = None) -> bool:
    if not path.is_file() or path.stat().st_size == 0:
        return False
    if expected is None and prefix is None:
        return True
    digest = sha256(path)
    return digest == expected if expected else digest.startswith(prefix)


def fetch_hf(repo, rev, filename, subdir, expected):
    dest_dir = MODELS / subdir if subdir else MODELS
    dest = dest_dir / filename
    if check(dest, expected):
        print(f"  ok      {dest.relative_to(ROOT)}")
        return
    print(f"  fetch   {repo}@{rev[:7]}/{filename}")
    hf_hub_download(repo_id=repo, revision=rev, filename=filename, local_dir=dest_dir)
    if not check(dest, expected):
        sys.exit(f"Checksum mismatch for {dest}. Delete it and run again.")


def fetch_url(url, dest: Path, prefix=None):
    if check(dest, prefix=prefix):
        print(f"  ok      {dest.relative_to(ROOT)}")
        return
    print(f"  fetch   {url}")
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    with requests.get(url, stream=True, timeout=60) as r:
        r.raise_for_status()
        with open(tmp, "wb") as f:
            shutil.copyfileobj(r.raw, f)
    tmp.replace(dest)
    if not check(dest, prefix=prefix):
        sys.exit(f"Checksum mismatch for {dest}. Delete it and run again.")


def fetch_face_parse(dest: Path):
    if check(dest, FACE_PARSE_SHA256):
        print(f"  ok      {dest.relative_to(ROOT)}")
        return
    import gdown

    print("  fetch   face-parsing 79999_iter.pth (Google Drive)")
    dest.parent.mkdir(parents=True, exist_ok=True)
    gdown.download(id=FACE_PARSE_GDRIVE_ID, output=str(dest), quiet=True)
    if not check(dest, FACE_PARSE_SHA256):
        sys.exit(f"Checksum mismatch for {dest}. Delete it and run again.")


def fetch_s3fd():
    import torch

    hub_dir = Path(torch.hub.get_dir()) / "checkpoints"
    dest = hub_dir / Path(S3FD_URL).name
    if dest.is_file():
        print(f"  ok      {dest}")
        return
    print(f"  fetch   {S3FD_URL}")
    torch.hub.load_state_dict_from_url(S3FD_URL, check_hash=True, progress=False)


def main():
    if not (ROOT / "MuseTalk" / "scripts" / "inference.py").is_file():
        sys.exit("MuseTalk submodule is missing. Run: git submodule update --init")
    print(f"Downloading weights into {MODELS.relative_to(ROOT)}/")
    for entry in HF_FILES:
        fetch_hf(*entry)
    fetch_url(RESNET18_URL, MODELS / "face-parse-bisent" / "resnet18-5c106cde.pth", RESNET18_SHA256_PREFIX)
    fetch_face_parse(MODELS / "face-parse-bisent" / "79999_iter.pth")
    fetch_s3fd()
    print("All weights in place.")


if __name__ == "__main__":
    main()
