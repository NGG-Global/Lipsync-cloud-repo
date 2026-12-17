#!/usr/bin/env python3
"""Checks on the finished film that tools/check.py does not make.

  conform   every sync shot of the film is compared, frame by frame, with its reel at offsets of -2..+2 frames;
            the cut is frame-exact when offset 0 gives the smallest difference
  audio     the per-speaker driving audio of shots at the start, middle and end of the film is cross-correlated
            with the film's own sound track; the peak should sit at 0 ms
  picture   the black ending, the first frame of the creature image and the cut before it

Usage (from the package folder):  ../.venv/bin/python tools/verify_film.py [output/SCP-4975.mp4]
"""
import csv
import subprocess as sp
import sys
import wave
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
W, H = 320, 180


def rows(name):
    with open(ROOT / "timeline" / f"{name}.csv", encoding="utf-8-sig", newline="") as fh:
        return list(csv.DictReader(fh))


def gray_stream(path):
    cmd = ["ffmpeg", "-nostdin", "-v", "error", "-i", str(path), "-vf", f"scale={W}:{H}:flags=area,format=gray",
           "-f", "rawvideo", "-"]
    proc = sp.Popen(cmd, stdout=sp.PIPE)
    while True:
        buf = proc.stdout.read(W * H)
        if len(buf) < W * H:
            break
        yield np.frombuffer(buf, np.uint8).reshape(H, W).astype(np.int16)
    proc.wait()


def main():
    film = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "output" / "SCP-4975.mp4"
    shots, segs = rows("shots"), {r["shot"]: r for r in rows("segments")}
    reel_cache = {}

    def reel(name):
        if name not in reel_cache:
            if len(reel_cache) >= 8:
                reel_cache.pop(next(iter(reel_cache)))
            reel_cache[name] = np.stack(list(gray_stream(ROOT / "renders" / "v15" / f"{name}.mp4")))
        return reel_cache[name]

    # ---- conform -------------------------------------------------------------------------------------------
    stream = gray_stream(film)
    best, exact, static, worst0, total, ratio = {}, 0, 0, 0.0, 0, 0.0
    black_mean, creature = [], {}
    prev = None
    for s in shots:
        n = int(s["out_f"]) - int(s["in_f"])
        frames = []
        for k in range(n):
            f = next(stream)
            idx = int(s["in_f"]) + k
            if s["asset"] == "BLACK":
                black_mean.append(float(f.mean()))
            if idx == 14686:
                creature = {"shot": s["shot"], "asset": s["asset"], "cut": float(np.abs(f - prev).mean())}
            prev = f
            frames.append(f)
        total += n
        if s["mode"] != "sync":
            continue
        seg = segs[s["shot"]]
        r, a = reel(seg["reel"]), int(seg["in_f"])
        fa = np.stack(frames)
        moving = r[a:a + n].std(0) > 1.0      # the pixels the reel changes during this shot (mouth and jaw)
        if moving.sum() < 20:
            static += 1                       # no motion in the shot: offsets cannot be told apart
            continue
        d = {o: float(np.abs(fa - r[a + o:a + o + n])[:, moving].mean()) for o in range(-2, 3)}
        o = min(d, key=d.get)
        others = min(v for k, v in d.items() if k != 0)
        if o == 0 and d[0] < 0.7 * others:
            exact += 1
        best[s["shot"]] = (o, d)
        ratio = max(ratio, d[0] / others)
        worst0 = max(worst0, d[0])
    left = sum(1 for _ in stream)
    off = {k: v for k, v in best.items() if v[0] != 0}
    print(f"frames read {total + left} (expected {int(shots[-1]['out_f'])})")
    print(f"conform: {len(best) + static} sync shots; in the moving area offset 0 is the clear minimum in {exact}; "
          f"{static} shots have no motion; another offset is better in {len(off)}; "
          f"largest difference at offset 0: {worst0:.2f} levels; "
          f"worst ratio of offset 0 to the next best offset: {ratio:.2f}")
    for k, (o, d) in off.items():
        print("  OFFSET", k, o, {a: round(b, 2) for a, b in d.items()})
    print(f"black ending: {len(black_mean)} frames, luma mean {np.mean(black_mean):.2f} "
          f"(min {min(black_mean):.2f}, max {max(black_mean):.2f}; full-range grey, 0 is black)")
    print(f"frame 14686: shot {creature.get('shot')} asset {creature.get('asset')}, "
          f"difference from frame 14685 {creature.get('cut', 0):.1f} levels (a cut)")

    # ---- audio ---------------------------------------------------------------------------------------------
    pcm = sp.check_output(["ffmpeg", "-nostdin", "-v", "error", "-i", str(film), "-vn", "-ac", "1", "-ar", "16000",
                           "-f", "s16le", "-"])
    mix = np.frombuffer(pcm, np.int16).astype(np.float32)
    print(f"film audio: {len(mix) / 16000:.3f} s at 16 kHz")
    sync = [s for s in shots if s["mode"] == "sync" and int(s["frames"]) >= 50]
    third = len(sync) // 3
    picks = sync[:3] + sync[third + third // 2:third + third // 2 + 3] + sync[-3:]
    pad = 1600                                 # search +-100 ms
    for s in picks:
        seg = segs[s["shot"]]
        with wave.open(str(ROOT / "drive" / f"{seg['reel']}.wav")) as w:
            w.setpos(int(seg["in_f"]) * 640)
            drv = np.frombuffer(w.readframes(int(s["frames"]) * 640), np.int16).astype(np.float32)
        lo = int(s["in_f"]) * 640
        ref = mix[lo - pad:lo + len(drv) + pad]
        if len(ref) < len(drv) + 2 * pad or not drv.any():
            continue
        c = np.correlate(ref - ref.mean(), drv - drv.mean(), mode="valid")
        lag = int(np.argmax(np.abs(c))) - pad
        peak = float(np.abs(c).max() / (np.linalg.norm(drv - drv.mean()) * np.linalg.norm(ref - ref.mean()) + 1e-9))
        print(f"  {s['shot']} {s['start']} {seg['reel']}: sound track vs driving audio {lag / 16:+.2f} ms "
              f"(correlation {peak:.2f})")


if __name__ == "__main__":
    main()
