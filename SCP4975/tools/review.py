#!/usr/bin/env python3
"""Review sheets and measurements for the lip-sync reels and the finished film (no model needed).

  ../.venv/bin/python tools/review.py sheet S001 S003 S226     # mouth crops across a shot, with loudness bars
  ../.venv/bin/python tools/review.py holds                    # listening holds: is every pixel still the still?
  ../.venv/bin/python tools/review.py sync                     # picture-to-sound offset per reel
  ../.venv/bin/python tools/review.py film S003 S226           # the same sheets, cut from output/SCP-4975.mp4

Sheets go to work/review/. Each tile shows the lower face of one frame; the bar under it is the loudness of the
speaker's own drive audio in that frame (green: a frame that carries speech of the on-camera speaker, grey: hold).
"""
from __future__ import annotations

import csv
import json
import sys
import wave
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "work" / "review"
FPS = 25


def rows(name):
    return list(csv.DictReader(open(ROOT / "timeline" / f"{name}.csv", encoding="utf-8-sig")))


SHOTS = {s["shot"]: s for s in rows("shots")}
SEGS = {s["shot"]: s for s in rows("segments")}
JOBS = {j["reel"]: j for j in rows("jobs")}
TURNS = rows("turns")


def status(reel):
    return json.loads((ROOT / JOBS[reel]["result"]).with_suffix(".json").read_text())


def envelope(reel, n):
    with wave.open(str(ROOT / JOBS[reel]["audio"])) as w:
        a = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32) / 32768
    hop = 16000 // FPS
    return np.sqrt((a[:n * hop].reshape(n, hop) ** 2).mean(1))


def speech_mask(shot):
    s = SHOTS[shot]
    a, f = int(s["in_f"]), int(s["frames"])
    m = np.zeros(f, bool)
    for n in map(int, s["drive_turns"].split()):
        t = TURNS[n - 1]
        m[max(0, int(t["start_cs"]) // 4 - a):min(f, (int(t["end_cs"]) + 3) // 4 - a)] = True
    return m


def read_frames(path, start, count):
    cap = cv2.VideoCapture(str(path))
    cap.set(cv2.CAP_PROP_POS_FRAMES, start)
    out = []
    for _ in range(count):
        ok, fr = cap.read()
        if not ok:
            break
        out.append(fr)
    cap.release()
    return out


def lower_face(box, scale=1.0):
    x1, y1, x2, y2 = [v * scale for v in box]
    w, h = x2 - x1, y2 - y1
    return int(x1 - 0.10 * w), int(y1 + 0.30 * h), int(x2 + 0.10 * w), int(y2 + 0.06 * h)


def sheet(shot, film=False, tiles=24):
    seg = SEGS[shot]
    reel = seg["reel"]
    st = status(reel)
    f = int(SHOTS[shot]["frames"])
    if film:
        src, start, scale = ROOT / "output" / "SCP-4975.mp4", int(SHOTS[shot]["in_f"]), None
    else:
        src, start, scale = ROOT / JOBS[reel]["result"], int(seg["in_f"]), 1.0
    frames = read_frames(src, start, f)
    if scale is None:
        scale = frames[0].shape[1] / 1344
    env = envelope(reel, int(JOBS[reel]["frames"]))[int(seg["in_f"]):int(seg["in_f"]) + f]
    peak = max(1e-4, float(envelope(reel, int(JOBS[reel]["frames"])).max()))
    sp = speech_mask(shot)
    x1, y1, x2, y2 = lower_face(st["bbox"], scale)
    idx = np.unique(np.linspace(0, len(frames) - 1, min(tiles, len(frames))).astype(int))
    cells = []
    for i in idx:
        crop = cv2.resize(frames[i][max(0, y1):y2, max(0, x1):x2], (200, 200), interpolation=cv2.INTER_CUBIC)
        bar = np.full((26, 200, 3), 30, np.uint8)
        v = int(196 * min(1.0, env[i] / peak))
        bar[4:22, 2:2 + v] = (80, 200, 80) if sp[i] else (130, 130, 130)
        cv2.putText(crop, f"{i}", (4, 16), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 0, 0), 3)
        cv2.putText(crop, f"{i}", (4, 16), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 255, 255), 1)
        cells.append(np.vstack([crop, bar]))
    per_row = 8
    while len(cells) % per_row:
        cells.append(np.zeros_like(cells[0]))
    img = np.vstack([np.hstack(cells[i:i + per_row]) for i in range(0, len(cells), per_row)])
    OUT.mkdir(parents=True, exist_ok=True)
    dest = OUT / f"{'film' if film else 'reel'}_{shot}.jpg"
    cv2.imwrite(str(dest), img, [cv2.IMWRITE_JPEG_QUALITY, 90])
    print(dest, f"{SHOTS[shot]['asset']} {SHOTS[shot]['start']}-{SHOTS[shot]['end']} frames {f} speech {int(sp.sum())}")


def holds():
    """Every reel frame outside the speaker's own turns must be the still (finish.py relies on it)."""
    worst = []
    for reel, job in JOBS.items():
        res = ROOT / job["result"]
        if not res.is_file():
            continue
        st = status(reel)
        n = int(job["frames"])
        gen = np.zeros(n, bool)
        for shot, seg in SEGS.items():
            if seg["reel"] != reel:
                continue
            sp = speech_mask(shot)
            off = int(seg["in_f"])
            w = sp.copy()
            w[:-1] |= sp[1:]                       # one guard frame before
            w[1:] |= sp[:-1]
            w[2:] |= sp[:-2]                       # two guard frames after
            gen[off:off + len(sp)] = w
        frames = read_frames(res, 0, n)
        x1, y1, x2, y2 = lower_face(st["bbox"])
        ref = ref_bg = None
        diffs, bg = [], []
        for i, fr in enumerate(frames):
            if gen[i]:
                continue
            crop = fr[max(0, y1):y2, max(0, x1):x2].astype(np.int16)
            bx1, by1, bx2, by2 = st["bbox"]                    # control: the upper face (eyes, forehead) has the
            back = fr[max(0, by1 - (by2 - by1) // 4):by1 + (by2 - by1) // 3, bx1:bx2].astype(np.int16)  # same skin texture and is never touched by the model
            if ref is None:
                ref, ref_bg = crop, back
                continue
            diffs.append(float(np.abs(crop - ref).mean()))
            bg.append(float(np.abs(back - ref_bg).mean()))
        m, b = (max(diffs), max(bg)) if diffs else (0.0, 0.0)
        worst.append((m - b, m, b, reel))
        print(f"{reel:8s} hold frames {int((~gen).sum()):4d}  largest change, lower face {m:.3f} / upper face {b:.3f} levels")
    if worst:
        w = max(worst)
        print(f"reels checked {len(worst)}; largest excess of the lower face over the upper face on a hold frame: "
              f"{w[0]:+.3f} levels ({w[3]}). The upper face is never changed, so its figure is the encoder's own noise.")


def sync():
    lag_hist = {}
    for reel in JOBS:
        side = (ROOT / JOBS[reel]["result"]).with_suffix(".json")
        if not side.is_file():
            continue
        st = json.loads(side.read_text())
        lag_hist[st["bestLag"]] = lag_hist.get(st["bestLag"], 0) + 1
        print(f"{reel:8s} speech {st['speechFrames']:4d}f motion {st['motion']:.2f} syncCorr {st['syncCorr']:+.2f} "
              f"best offset {st['bestLag']} frames (corr {st['motionLagCorr'].get(str(st['bestLag']), '')}) "
              f"lm {st['landmarkScore']} {st['secondsPerGeneratedFrame']:.2f}s/f")
    print("offset histogram (frames, positive = picture after sound):", dict(sorted(lag_hist.items(), key=lambda kv: (kv[0] is None, kv[0]))))


if __name__ == "__main__":
    cmd, args = (sys.argv[1], sys.argv[2:]) if len(sys.argv) > 1 else ("", [])
    if cmd == "sheet":
        for s in args:
            sheet(s)
    elif cmd == "film":
        for s in args:
            sheet(s, film=True)
    elif cmd == "holds":
        holds()
    elif cmd == "sync":
        sync()
    else:
        sys.exit(__doc__)
