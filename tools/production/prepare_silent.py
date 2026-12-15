#!/usr/bin/env python3
"""Render the silent-character reaction segments of config/silent_overrides.json.

Sources in public/silent-reactions are left untouched (24 or 30 fps, with audio). Each segment becomes
public/silent-cache/<id>.mp4: muted, constant 25 fps, PTS reset to zero, exactly toFrame-fromFrame frames
(retimed or frozen as the map says, last frame cloned if one is short), H.264 yuv420p BT.709.
public/silent-cache/manifest.json lists them for the edit. Re-running skips segments whose inputs are
unchanged. Python standard library + ffmpeg only.
"""
import hashlib
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "public" / "silent-reactions"
CACHE = ROOT / "public" / "silent-cache"
CFG = ROOT / "config" / "silent_overrides.json"
FPS = 25


def count_frames(p: Path):
    r = subprocess.run(["ffprobe", "-v", "error", "-count_frames", "-select_streams", "v:0", "-show_entries",
                        "stream=nb_read_frames,width,height,r_frame_rate", "-of", "json", str(p)],
                       capture_output=True, text=True)
    s = json.loads(r.stdout)["streams"][0]
    return int(s["nb_read_frames"]), s["width"], s["height"], s["r_frame_rate"]


def has_audio(p: Path) -> bool:
    r = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "stream=index",
                        "-of", "csv=p=0", str(p)], capture_output=True, text=True)
    return bool(r.stdout.strip())


def main():
    force = "--force" in sys.argv
    cfg = json.loads(CFG.read_text(encoding="utf-8"))
    CACHE.mkdir(parents=True, exist_ok=True)
    old = {}
    if (CACHE / "manifest.json").is_file():
        old = {s["id"]: s for s in json.loads((CACHE / "manifest.json").read_text())["segments"]}
    out_segments, errors = [], []
    for seg in cfg["segments"]:
        src = SRC / seg["file"]
        n = seg["toFrame"] - seg["fromFrame"]
        dst = CACHE / f"{seg['id']}.mp4"
        if not src.is_file():
            errors.append(f"{seg['id']}: source missing: {seg['file']}")
            continue
        key = hashlib.sha1(json.dumps([seg["file"], src.stat().st_size, seg["srcIn"], seg["srcOut"], seg["mode"], n,
                                       "v3"]).encode()).hexdigest()[:12]
        rec = dict(seg, frames=n, cache=f"silent-cache/{seg['id']}.mp4", key=key,
                   motionFrames=n if seg["mode"] == "fit" else min(n, round((seg["srcOut"] - seg["srcIn"]) * FPS)))
        if not force and dst.is_file() and old.get(seg["id"], {}).get("key") == key and count_frames(dst)[0] == n:
            rec.update(width=old[seg["id"]]["width"], height=old[seg["id"]]["height"])
            out_segments.append(rec)
            print(f"ok       {seg['id']:16s} {n:4d} frames")
            continue
        src_dur = seg["srcOut"] - seg["srcIn"]
        # 'fit': stretch the trimmed source onto the target duration; 'freeze': normal speed then hold
        factor = (n / FPS) / src_dur if seg["mode"] == "fit" else 1.0
        # frames that carry motion; the rest of a 'freeze' segment repeats the last of them
        motion = n if seg["mode"] == "fit" else min(n, round(src_dur * FPS))
        vf = (f"trim=start={seg['srcIn']}:end={seg['srcOut'] + 0.2},setpts=(PTS-STARTPTS)*{factor:.6f},"
              f"fps={FPS},trim=end_frame={motion},tpad=stop_mode=clone:stop_duration=10,"
              "scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int+bicubic,format=yuv420p")
        # a held frame must not pulse at keyframes: one GOP for 'freeze', short GOPs (fast seeking) otherwise
        gop = "600" if seg["mode"] == "freeze" else "12"
        cmd = ["ffmpeg", "-y", "-v", "error", "-i", str(src), "-an", "-vf", vf, "-frames:v", str(n),
               "-c:v", "libx264", "-preset", "medium", "-crf", "14", "-g", gop, "-r", str(FPS),
               "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
               "-movflags", "+faststart", str(dst)]
        r = subprocess.run(cmd, capture_output=True, text=True)
        if r.returncode != 0:
            errors.append(f"{seg['id']}: ffmpeg failed: {r.stderr.strip()[:200]}")
            continue
        frames, w, h, rate = count_frames(dst)
        if frames != n or rate != f"{FPS}/1" or has_audio(dst):
            errors.append(f"{seg['id']}: got {frames} frames at {rate} (expected {n} at {FPS}/1), audio={has_audio(dst)}")
            continue
        if abs(w / h - 16 / 9) > 0.01:
            errors.append(f"{seg['id']}: aspect ratio {w}x{h} is not 16:9")
        rec.update(width=w, height=h)
        out_segments.append(rec)
        print(f"rendered {seg['id']:16s} {n:4d} frames  {w}x{h}  speed x{1 / factor:.3f}")
    (CACHE / "manifest.json").write_text(json.dumps(
        {"fps": FPS, "segments": out_segments, "keepStill": cfg.get("keepStill", [])}, ensure_ascii=False, indent=1),
        encoding="utf-8")
    files = {s["file"] for s in out_segments}
    print(f"silent reactions: {len(out_segments)} segments from {len(files)} source files -> public/silent-cache/")
    for e in errors:
        print("ERROR:", e)
    sys.exit(1 if errors else 0)


if __name__ == "__main__":
    main()
