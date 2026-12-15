#!/usr/bin/env python3
"""npm run prepare — validate the production assets and cut one WAV per dialogue line.

Python standard library + ffmpeg only, so it also works before ./setup.sh has run.
Outputs:
  public/audio/master.wav        lossless decode of the master (original MP3 is left untouched)
  public/dialogue/001..202.wav   16 kHz mono PCM, exact inMs..outMs
  out/reports/asset_validation.json
Re-running skips segments that already exist with the right length (use --force to recut).
"""
import argparse
import hashlib
import json
import shutil
import subprocess
import sys
import wave
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import (CHARACTERS, CHAR_KEYS, DIALOGUE, FPS, MASTER_MP3, MASTER_WAV, OUT, ROOT,  # noqa: E402
                    SILENT, char_key, load_timeline, wav_path)

EXPECT = {"lines": 202, "shots": 213, "images": 50, "speakers": 10, "frames": 21949}


def sha256(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def jpeg_size(p: Path):
    """Image dimensions via ffprobe (also proves the file decodes)."""
    r = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height",
                        "-of", "csv=p=0", str(p)], capture_output=True, text=True)
    try:
        w, h = r.stdout.strip().split(",")[:2]
        return int(w), int(h)
    except ValueError:
        return None


def validate(t: dict) -> tuple[list, list, dict]:
    errors, warnings = [], []
    lines, shots = t["lines"], t["shots"]

    if not MASTER_MP3.is_file():
        errors.append(f"audio master missing: {MASTER_MP3}")
    elif sha256(MASTER_MP3) != t["sha256"]:
        errors.append("audio master SHA-256 differs from timeline.json: do not shift cuts, find the right master")

    if [l["id"] for l in lines] != list(range(1, EXPECT["lines"] + 1)):
        errors.append("dialogue line ids are not contiguous 1..202")
    if len(shots) != EXPECT["shots"]:
        errors.append(f"expected {EXPECT['shots']} shots, found {len(shots)}")
    if t["fps"] != FPS or t["durationInFrames"] != EXPECT["frames"]:
        errors.append("fps / durationInFrames differ from 25 / 21949")

    # shots: contiguous frames 0..21949, no gaps or overlaps
    if shots[0]["fromFrame"] != 0 or shots[-1]["toFrame"] != t["durationInFrames"]:
        errors.append("shots do not cover frame 0 .. last frame")
    for a, b in zip(shots, shots[1:]):
        if a["toFrame"] != b["fromFrame"]:
            errors.append(f"frame gap/overlap between shots at {a['toFrame']} / {b['fromFrame']}")
    for s in shots:
        if s["toFrame"] <= s["fromFrame"]:
            errors.append(f"empty shot at frame {s['fromFrame']}")

    # images
    referenced = {l["image"] for l in lines} | {s["image"] for s in shots} | {s["right"] for s in shots if s.get("right")}
    on_disk = {str(p.relative_to(CHARACTERS)).replace("\\", "/") for p in CHARACTERS.rglob("*.jpg")}
    for img in sorted(referenced - on_disk):
        errors.append(f"image referenced but missing: {img}")
    for img in sorted(on_disk - referenced):
        warnings.append(f"image on disk but never referenced: {img}")
    if len(on_disk) != EXPECT["images"]:
        errors.append(f"expected {EXPECT['images']} images, found {len(on_disk)}")
    sizes = {}
    for img in sorted(on_disk):
        sz = jpeg_size(CHARACTERS / img)
        sizes.setdefault(str(sz), 0)
        sizes[str(sz)] += 1
        if sz is None:
            errors.append(f"unreadable JPEG: {img}")
        elif sz[0] % 2 or sz[1] % 2:
            errors.append(f"odd dimensions (H.264 needs even): {img} {sz}")
    for img in referenced:
        if img.split("/")[0] not in CHAR_KEYS:
            errors.append(f"unknown character folder: {img}")

    # speakers
    speakers = {}
    for l in lines:
        k = char_key(l["image"])
        speakers.setdefault(l["speaker"], set()).add(k)
        if k in SILENT:
            errors.append(f"line {l['id']} is assigned to a silent character ({k})")
        if l["outMs"] <= l["inMs"] or l["outMs"] > t["durationMs"]:
            errors.append(f"line {l['id']} has invalid timing")
    if len(speakers) != EXPECT["speakers"]:
        errors.append(f"expected {EXPECT['speakers']} speakers, found {len(speakers)}")
    for sp, keys in speakers.items():
        if len(keys) != 1:
            errors.append(f"speaker '{sp}' is mapped to several characters: {keys}")

    overlaps = [(a["id"], b["id"], a["outMs"] - b["inMs"]) for a, b in zip(lines, lines[1:]) if b["inMs"] < a["outMs"]]
    for a, b, ms in overlaps:
        warnings.append(f"lines {a} and {b} overlap by {ms} ms: their segments contain both voices (flagged for special handling)")

    summary = {"lines": len(lines), "shots": len(shots), "images": len(on_disk), "imageSizes": sizes,
               "speakers": {sp: next(iter(k)) for sp, k in speakers.items()},
               "overlaps": [{"a": a, "b": b, "ms": ms} for a, b, ms in overlaps],
               "dialogueSeconds": round(sum(l["outMs"] - l["inMs"] for l in lines) / 1000, 3)}
    return errors, warnings, summary


def wav_ok(p: Path, ms: int) -> bool:
    try:
        with wave.open(str(p), "rb") as w:
            return (w.getframerate(), w.getnchannels(), w.getsampwidth()) == (16000, 1, 2) and \
                abs(w.getnframes() - round(ms * 16)) <= 16
    except (wave.Error, OSError, EOFError):
        return False


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--force", action="store_true", help="recut all segments")
    ap.add_argument("--validate-only", action="store_true")
    args = ap.parse_args()

    t = load_timeline()
    errors, warnings, summary = validate(t)
    report = OUT / "reports" / "asset_validation.json"
    report.parent.mkdir(parents=True, exist_ok=True)

    cut = skipped = 0
    if not errors and not args.validate_only:
        if not shutil.which("ffmpeg"):
            errors.append("ffmpeg not found: cannot cut dialogue segments")
        else:
            MASTER_WAV.parent.mkdir(parents=True, exist_ok=True)
            if args.force or not MASTER_WAV.is_file():
                # One lossless decode; every cut is then sample-accurate from PCM.
                subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(MASTER_MP3), "-c:a", "pcm_s16le",
                                str(MASTER_WAV)], check=True)
            DIALOGUE.mkdir(parents=True, exist_ok=True)
            for l in t["lines"]:
                out, ms = wav_path(l["id"]), l["outMs"] - l["inMs"]
                if not args.force and wav_ok(out, ms):
                    skipped += 1
                    continue
                subprocess.run(["ffmpeg", "-y", "-v", "error", "-ss", f"{l['inMs'] / 1000:.3f}", "-t", f"{ms / 1000:.3f}",
                                "-i", str(MASTER_WAV), "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", str(out)],
                               check=True)
                if not wav_ok(out, ms):
                    errors.append(f"segment {out.name} has the wrong length or format")
                cut += 1
            summary["segments"] = {"cut": cut, "alreadyPresent": skipped, "dir": str(DIALOGUE.relative_to(ROOT))}

    report.write_text(json.dumps({"ok": not errors, "errors": errors, "warnings": warnings, "summary": summary},
                                 ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"assets: {summary['images']} images, {summary['lines']} lines, {summary['shots']} shots, "
          f"{len(summary['speakers'])} speakers, {summary['dialogueSeconds']} s of dialogue")
    if not args.validate_only and not errors:
        print(f"dialogue segments: {cut} cut, {skipped} already present -> {DIALOGUE.relative_to(ROOT)}/")
    for w in warnings:
        print("warning:", w)
    for e in errors:
        print("ERROR:", e)
    print(f"report: {report.relative_to(ROOT)}")
    sys.exit(1 if errors else 0)


if __name__ == "__main__":
    main()
