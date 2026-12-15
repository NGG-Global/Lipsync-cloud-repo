#!/usr/bin/env python3
"""Lip-sync still images to existing audio with MuseTalk v1.5.

Examples
--------
  # One image, one audio file
  ./lipsync.sh --image inputs/images/anna.jpg --audio inputs/audio/anna.wav

  # Batch: every image in inputs/images paired with inputs/audio
  #   - one audio file in inputs/audio  -> used for every image
  #   - several audio files             -> paired by file name (anna.jpg <-> anna.wav)
  ./lipsync.sh

  # The same audio for every image in inputs/images
  ./lipsync.sh --audio inputs/audio/narration.wav

  # Batch with an explicit mapping (CSV with columns: image,audio)
  ./lipsync.sh --pairs inputs/pairs.csv

Results are written to outputs/<image>__<audio>.mp4 (H.264 + AAC, 25 fps).
"""
import argparse
import csv
import datetime as dt
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MUSETALK = ROOT / "MuseTalk"
RUNNER = ROOT / "tools" / "musetalk_runner.py"

IMAGE_EXT = {".jpg", ".jpeg", ".png", ".bmp", ".webp", ".tif", ".tiff"}
AUDIO_EXT = {".wav", ".mp3", ".m4a", ".aac", ".flac", ".ogg", ".opus", ".wma", ".mp4", ".mov"}


def list_files(folder: Path, exts):
    if not folder.is_dir():
        return []
    return sorted(p for p in folder.iterdir() if p.is_file() and p.suffix.lower() in exts)


def build_jobs(args):
    """Return a list of (image_path, audio_path) pairs."""
    if args.image:
        if not args.audio:
            sys.exit("--image needs --audio.")
        return [(Path(args.image), Path(args.audio))]

    if args.pairs:
        base = Path(args.pairs).resolve().parent
        jobs = []
        with open(args.pairs, newline="", encoding="utf-8-sig") as f:
            for row in csv.DictReader(f):
                img, aud = Path(row["image"].strip()), Path(row["audio"].strip())
                jobs.append((img if img.is_absolute() else base / img,
                             aud if aud.is_absolute() else base / aud))
        return jobs

    images = list_files(Path(args.images_dir), IMAGE_EXT)
    if not images:
        sys.exit(f"No images found in {args.images_dir}")
    if args.audio:  # one audio file for every image
        return [(img, Path(args.audio)) for img in images]

    audios = list_files(Path(args.audio_dir), AUDIO_EXT)
    if not audios:
        sys.exit(f"No audio files found in {args.audio_dir}")
    if len(audios) == 1:
        return [(img, audios[0]) for img in images]

    by_stem = {a.stem.lower(): a for a in audios}
    jobs, unmatched = [], []
    for img in images:
        aud = by_stem.get(img.stem.lower())
        (jobs.append((img, aud)) if aud else unmatched.append(img.name))
    if unmatched:
        print(f"Warning: no audio with a matching name for: {', '.join(unmatched)}")
    if not jobs:
        sys.exit("No image/audio pairs matched by name. Rename the files or use --pairs.")
    return jobs


def prepare_image(src: Path, dst: Path, max_size: int):
    """Apply EXIF rotation, convert to RGB, cap the long side, force even dimensions (H.264 needs them)."""
    from PIL import Image, ImageOps

    with Image.open(src) as im:
        im = ImageOps.exif_transpose(im).convert("RGB")
        w, h = im.size
        if max_size and max(w, h) > max_size:
            scale = max_size / max(w, h)
            im = im.resize((round(w * scale), round(h * scale)), Image.LANCZOS)
            w, h = im.size
        if w % 2 or h % 2:
            im = im.crop((0, 0, w - w % 2, h - h % 2))
        im.save(dst)


def prepare_audio(src: Path, dst: Path):
    """Decode any audio/video container to 16-bit PCM WAV, keeping the original sample rate."""
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(src), "-vn", "-c:a", "pcm_s16le", str(dst)],
                   check=True)


def cpu_supports_bf16() -> bool:
    try:
        flags = Path("/proc/cpuinfo").read_text()
    except OSError:
        return False
    return "amx_bf16" in flags or "avx512_bf16" in flags


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--image", help="single image file")
    p.add_argument("--audio", help="audio file (with --image: one job; alone: used for every image)")
    p.add_argument("--images-dir", default=str(ROOT / "inputs" / "images"))
    p.add_argument("--audio-dir", default=str(ROOT / "inputs" / "audio"))
    p.add_argument("--pairs", help="CSV file with columns image,audio (paths relative to the CSV)")
    p.add_argument("--output-dir", default=str(ROOT / "outputs"))
    p.add_argument("--precision", choices=["auto", "fp32", "bf16", "fp16"], default="auto",
                   help="auto: fp16 on GPU, bf16 on CPUs with AMX/AVX512-BF16, otherwise fp32")
    p.add_argument("--fps", type=int, default=25, help="output frame rate (MuseTalk is trained at 25)")
    p.add_argument("--batch-size", type=int, default=8)
    p.add_argument("--max-size", type=int, default=1920,
                   help="downscale images whose long side exceeds this (0 = keep original)")
    p.add_argument("--keep-work", action="store_true", help="keep the intermediate work folder")
    args = p.parse_args()

    if not (MUSETALK / "models" / "musetalkV15" / "unet.pth").is_file():
        sys.exit("Model weights are missing. Run ./setup.sh first.")

    jobs = build_jobs(args)
    for img, aud in jobs:
        for f in (img, aud):
            if not f.is_file():
                sys.exit(f"File not found: {f}")

    import torch

    on_gpu = torch.cuda.is_available()
    precision = args.precision
    if precision == "auto":
        precision = "fp16" if on_gpu else ("bf16" if cpu_supports_bf16() else "fp32")
    if precision == "fp16" and not on_gpu:
        sys.exit("fp16 needs a CUDA GPU. Use --precision bf16 or fp32 on CPU.")
    if precision == "bf16" and on_gpu:
        sys.exit("bf16 mode here is a CPU optimisation. Use --precision fp16 on GPU.")

    out_dir = Path(args.output_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    run_id = dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    work = out_dir / ".work" / run_id
    (work / "in").mkdir(parents=True)

    # MuseTalk builds unquoted shell commands from file names and splits names on '.',
    # so every input gets a plain ASCII name inside the work folder.
    config_lines, plan = [], []
    for i, (img, aud) in enumerate(jobs):
        key = f"job{i:03d}"
        img_w, aud_w = work / "in" / f"{key}.png", work / "in" / f"{key}.wav"
        prepare_image(img, img_w, args.max_size)
        prepare_audio(aud, aud_w)
        final = out_dir / f"{img.stem}__{aud.stem}.mp4"
        plan.append((key, img, aud, final))
        config_lines += [f"{key}:", f'  video_path: "{img_w}"', f'  audio_path: "{aud_w}"',
                         f'  result_name: "{key}.mp4"', ""]
    config = work / "inference.yaml"
    config.write_text("\n".join(config_lines), encoding="utf-8")

    device = f"GPU ({torch.cuda.get_device_name(0)})" if on_gpu else f"CPU ({os.cpu_count()} cores)"
    print(f"{len(jobs)} job(s) | device: {device} | precision: {precision} | output: {out_dir}")

    cmd = [sys.executable, str(RUNNER),
           "--inference_config", str(config),
           "--result_dir", str(work / "results"),
           "--unet_model_path", "models/musetalkV15/unet.pth",
           "--unet_config", "models/musetalkV15/musetalk.json",
           "--version", "v15",
           "--fps", str(args.fps),
           "--batch_size", str(args.batch_size)]
    if precision == "fp16":
        cmd.append("--use_float16")
    elif precision == "bf16":
        cmd.append("--bf16")

    env = dict(os.environ, PYTHONWARNINGS="ignore")
    proc = subprocess.run(cmd, cwd=MUSETALK, env=env)

    # MuseTalk catches per-task errors and still exits 0, so success is judged by the output file.
    ok, failed = [], []
    for key, img, aud, final in plan:
        produced = work / "results" / "v15" / f"{key}.mp4"
        if produced.is_file() and produced.stat().st_size > 0:
            shutil.move(str(produced), final)
            ok.append(final)
        else:
            failed.append(f"{img.name} + {aud.name}")

    if not args.keep_work and not failed:
        shutil.rmtree(work, ignore_errors=True)

    print("\n=== Summary ===")
    for f in ok:
        print(f"  OK      {f}")
    for f in failed:
        print(f"  FAILED  {f}")
    if failed:
        print(f"\nWork files kept in {work} for inspection. A common cause is no detectable face "
              "(the face should be clear, frontal-ish and not too small in the frame).")
    sys.exit(0 if not failed and proc.returncode == 0 else 1)


if __name__ == "__main__":
    main()
