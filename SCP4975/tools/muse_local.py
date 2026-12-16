#!/usr/bin/env python3
"""Render the lip-sync reels with the MuseTalk v1.5 engine installed in this repository.

Stands in for `tools/muse.py --batch N`, which drives the upstream command line and expects CUDA. Inputs and
outputs are the same, so finish.py and check.py run unchanged:

  timeline/jobs.csv, drive/<reel>.wav          -> renders/v15/<reel>.mp4  (1344x756, 25 fps, exact frame count)
                                                  renders/v15/<reel>.json (measurements, used to resume)

  ../.venv/bin/python tools/muse_local.py --survey     # face boxes and masks of the 22 portraits -> work/survey
  ../.venv/bin/python tools/muse_local.py --pilot      # CR1_01, CB1_01, CN0_01, GR3_01
  ../.venv/bin/python tools/muse_local.py              # every reel still missing (resumable)

What differs from the upstream command line, and why:
  * The engine is tools/production/lipsync_batch.py (same weights, same UNet/VAE/Whisper calls). Only the mouth and
    jaw region of the portrait changes; every other pixel is the supplied still, so a cut between a rendered
    frame and the still (finish.py does this on listening holds) shows no change of texture or colour.
  * The face model runs only on the frames finish.py takes from the reel: the on-camera speaker's own turns with
    the same guard frames. Listening holds and the silent handles are written as the untouched still. finish.py
    discards those frames anyway; skipping them saves about a quarter of the inference time on a CPU.
    --full renders every frame through the model instead.
  * The mouth is eased from and to the still over the guard frames at both ends of a turn.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import subprocess as sp
import sys
import time
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]          # the SCP4975 package
REPO = ROOT.parent                                   # the repository that holds MuseTalk and its environment
sys.path.insert(0, str(REPO / "tools" / "production"))

VERSION = "scp4975-local-r1"
PILOT = ["CR1_01", "CB1_01", "CN0_01", "GR3_01"]
SIZE = (1344, 756)
FPS = 25
LOG = ROOT / "work" / "logs" / "muse_local.log"
FACES = ROOT / "config" / "faces.json"
# Weight of the generated mouth on the guard frames around a turn (1.0 on every frame that carries speech).
EASE_IN = (0.5,)            # the one guard frame before the first frame of speech
EASE_OUT = (0.67, 0.33)     # the two guard frames after the last frame of speech


def rows(name: str) -> list[dict]:
    return list(csv.DictReader(open(ROOT / "timeline" / f"{name}.csv", encoding="utf-8-sig")))


def log(msg: str) -> None:
    LOG.parent.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y-%m-%d %H:%M:%S")
    print(f"[{stamp[11:]}] {msg}", flush=True)
    with open(LOG, "a", encoding="utf-8") as f:
        f.write(f"{stamp} {msg}\n")


OVERRIDE: dict = {}      # --set, for test clips only


def face_cfg(asset: str) -> dict:
    from lipsync_batch import DETAIL_LO, DETAIL_RANGE
    c = {"method": "musetalk", "bbox": None, "face_hint": None, "extra_margin": 10, "mask": "parse",
         "upper_boundary_ratio": 0.5, "cheek_width": 90, "ellipse": None, "feather": 0.10, "color_match": True,
         "detail": 1.0, "chroma_lock": 0.0, "detail_lo": DETAIL_LO, "detail_range": DETAIL_RANGE}
    if FACES.is_file():
        cfg = json.loads(FACES.read_text(encoding="utf-8"))
        c.update(cfg.get("defaults", {}))
        c.update(cfg.get("assets", {}).get(asset, {}))
    c.update(OVERRIDE)
    return c


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def weights_for(reel: str, frames: int, segs: list[dict], shots: dict, turns: list[dict], full: bool):
    """Per reel frame: weight of the generated mouth (0 = untouched still) and whether the frame carries speech.

    Mirrors finish.py: a turn occupies shot frames start_cs//4 .. ceil(end_cs/4)-1; finish.py shows the reel from
    one frame before to one frame after that range (plus one), and the still everywhere else.
    """
    import numpy as np
    w = np.zeros(frames, np.float32)
    speech = np.zeros(frames, bool)
    for part in segs:
        if part["reel"] != reel:
            continue
        shot = shots[part["shot"]]
        a, f, off = int(shot["in_f"]), int(shot["frames"]), int(part["in_f"])
        for n in map(int, shot["drive_turns"].split()):
            t = turns[n - 1]
            s0 = max(0, int(t["start_cs"]) // 4 - a)
            s1 = min(f, (int(t["end_cs"]) + 3) // 4 - a)            # exclusive
            speech[off + s0:off + s1] = True
            w[off + s0:off + s1] = 1.0
            for k, v in enumerate(EASE_IN, 1):
                if s0 - k >= 0:
                    w[off + s0 - k] = max(w[off + s0 - k], v)
            for k, v in enumerate(EASE_OUT):
                if s1 + k < f:
                    w[off + s1 + k] = max(w[off + s1 + k], v)
        if full:
            w[off:off + f] = np.maximum(w[off:off + f], 1.0)
    return w, speech


def envelope(wav: Path, n: int):
    import numpy as np
    with wave.open(str(wav), "rb") as wf:
        a = np.frombuffer(wf.readframes(wf.getnframes()), np.int16).astype(np.float32) / 32768
        hop = wf.getframerate() // FPS
    a = a[:n * hop]
    return np.sqrt((a.reshape(n, hop) ** 2).mean(1))


def probe(path: Path):
    try:
        s = json.loads(sp.check_output(
            ["ffprobe", "-v", "error", "-count_frames", "-select_streams", "v:0", "-show_entries",
             "stream=nb_read_frames,r_frame_rate,width,height", "-of", "json", str(path)]))["streams"][0]
        return int(s["nb_read_frames"]), s["r_frame_rate"], (int(s["width"]), int(s["height"]))
    except (sp.CalledProcessError, KeyError, ValueError, IndexError):
        return None


def up_to_date(job: dict, key: str) -> bool:
    out = ROOT / job["result"]
    side = out.with_suffix(".json")
    if not (out.is_file() and side.is_file()):
        return False
    try:
        st = json.loads(side.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return False
    return st.get("key") == key and probe(out) == (int(job["frames"]), "25/1", SIZE)


def job_key(job: dict, c: dict, full: bool) -> str:
    blob = json.dumps([VERSION, sha(ROOT / job["image"]), sha(ROOT / job["audio"]), job["frames"], c, full,
                       EASE_IN, EASE_OUT], sort_keys=True)
    return hashlib.sha1(blob.encode()).hexdigest()[:16]


def render_reel(eng, job: dict, c: dict, w, speech, batch: int, key: str, full: bool,
                span: tuple[int, int] | None = None, dest: Path | None = None) -> dict:
    """Render one reel. With span=(a, b) only reel frames a..b-1 are written, to dest (a test clip)."""
    import numpy as np
    from common import ClipWriter, bgr_to_yuv420p_bt709
    torch = eng.torch
    frames = int(job["frames"])
    image, wav_file, out = str(ROOT / job["image"]), ROOT / job["audio"], dest or ROOT / job["result"]
    lo_f, hi_f = span or (0, frames)
    mat = eng.prepare_image(image, c)
    h, wd = mat["img"].shape[:2]
    if (wd, h) != SIZE:
        raise RuntimeError(f"unexpected portrait size {wd}x{h}")
    still_yuv = bgr_to_yuv420p_bt709(mat["img"])

    feats, length = eng.audio.get_audio_feature(str(wav_file), weight_dtype=eng.weight_dtype)
    with torch.no_grad():
        chunks = eng.audio.get_whisper_chunk(feats, eng.device, eng.weight_dtype, eng.whisper, length, fps=FPS,
                                             audio_padding_length_left=2, audio_padding_length_right=2)
    need = [i for i in range(lo_f, hi_f) if w[i] > 0 and i < len(chunks)]
    missed = int(sum(1 for i in range(lo_f, hi_f) if w[i] > 0 and i >= len(chunks)))
    ctx = (torch.autocast("cpu", dtype=torch.bfloat16) if eng.precision == "bf16"
           else torch.autocast("cpu", enabled=False))

    def faces():
        for j in range(0, len(need), batch):
            idx = need[j:j + batch]
            wb = chunks[idx].to(eng.device)
            lb = mat["latents"].repeat(len(idx), 1, 1, 1).to(eng.device, dtype=eng.weight_dtype)
            with torch.no_grad(), ctx:
                pred = eng.unet.model(lb, eng.timesteps, encoder_hidden_states=eng.pe(wb)).sample
                recon = eng.vae.decode_latents(pred)
            yield from recon

    gen = faces()
    need_set = set(need)
    writer = ClipWriter(out, wd, h)
    cx1, cy1, cx2, cy2 = mat["clip"]
    orig = mat["orig_large"]
    dev = np.zeros(frames, np.float32)
    mot = np.zeros(frames, np.float32)
    prev, prev_i = None, -9
    t0 = time.time()
    for i in range(lo_f, hi_f):
        if i in need_set:
            frame = eng.composite(mat, next(gen), float(w[i]), c["color_match"], float(c["detail"]),
                                  float(c["chroma_lock"]), float(c["detail_lo"]), float(c["detail_range"]))
            writer.write(frame)
            region = frame[cy1:cy2, cx1:cx2].astype(np.int16)
            dev[i] = float(np.abs(region - orig).mean())
            if prev is not None and prev_i == i - 1:
                mot[i] = float(np.abs(region - prev).mean())
            prev, prev_i = region, i
        else:
            writer.proc.stdin.write(still_yuv)
            writer.n += 1
    n_written = writer.close()
    secs = time.time() - t0

    env = envelope(wav_file, frames)
    sm = np.convolve(env, np.ones(3) / 3, mode="same")
    act = speech & (np.arange(frames) < len(chunks)) & (np.arange(frames) >= lo_f) & (np.arange(frames) < hi_f)
    corr = 0.0
    if act.sum() > 12 and dev[act].std() > 1e-6 and sm[act].std() > 1e-6:
        corr = float(np.corrcoef(dev[act], sm[act])[0, 1])
    lags = {}
    for lag in range(-4, 5):                      # positive: the picture trails the sound
        a = np.roll(mot, -lag)
        ok = act.copy()
        if lag > 0:
            ok[-lag:] = False
        elif lag < 0:
            ok[:-lag] = False
        if ok.sum() > 12 and a[ok].std() > 1e-6 and sm[ok].std() > 1e-6:
            lags[lag] = round(float(np.corrcoef(a[ok], sm[ok])[0, 1]), 3)
    best = max(lags, key=lags.get) if lags else None
    st = {"reel": job["reel"], "key": key, "version": VERSION, "engine": "MuseTalk v1.5 (repository engine)",
          "device": eng.device_label, "frames": n_written, "generatedFrames": len(need),
          "speechFrames": int(speech.sum()), "framesBeyondAudioFeatures": missed, "fullReel": full,
          "bbox": list(mat["bbox"]), "bboxSource": mat["geom"]["source"],
          "landmarkScore": mat["geom"]["landmarkScore"], "maskArea": round(mat["mask_area"]),
          "motion": round(float(mot[act].mean()) if act.any() else 0.0, 3),
          "deviation": round(float(dev[act].mean()) if act.any() else 0.0, 3),
          "syncCorr": round(corr, 3), "motionLagCorr": lags, "bestLag": best,
          "secondsPerGeneratedFrame": round(secs / max(1, len(need)), 3), "seconds": round(secs, 1),
          "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    got = probe(out)
    if got != (hi_f - lo_f, "25/1", SIZE):
        raise RuntimeError(f"written file does not match the job: {got}")
    if span is None:
        out.with_suffix(".json").write_text(json.dumps(st, indent=1), encoding="utf-8")
    return st


def survey(eng, jobs: list[dict]) -> None:
    """Face box and blend mask of every portrait, for a visual check before any inference."""
    import cv2
    import numpy as np
    dest = ROOT / "work" / "survey"
    dest.mkdir(parents=True, exist_ok=True)
    seen, tiles = set(), []
    for j in jobs:
        asset = j["reel"].split("_")[0]
        if asset in seen:
            continue
        seen.add(asset)
        c = face_cfg(asset)
        mat = eng.prepare_image(str(ROOT / j["image"]), c)
        g = mat["geom"]
        img = mat["img"].copy()
        cx1, cy1, cx2, cy2 = mat["clip"]
        tint = img[cy1:cy2, cx1:cx2].astype(np.float32)
        tint[..., 1] = np.clip(tint[..., 1] + 110 * mat["mask"][..., 0], 0, 255)
        img[cy1:cy2, cx1:cx2] = tint.astype(np.uint8)
        x1, y1, x2, y2 = mat["bbox"]
        cv2.rectangle(img, (x1, y1), (x2, y2), (0, 0, 255), 2)
        for d in g["detections"]:
            cv2.rectangle(img, (int(d[0]), int(d[1])), (int(d[2]), int(d[3])), (255, 160, 0), 1)
        label = f"{asset} box {x2 - x1}x{y2 - y1} lm {g['landmarkScore']} faces {len(g['detections'])}"
        cv2.putText(img, label, (16, 40), cv2.FONT_HERSHEY_SIMPLEX, 1.0, (0, 0, 0), 5)
        cv2.putText(img, label, (16, 40), cv2.FONT_HERSHEY_SIMPLEX, 1.0, (0, 255, 255), 2)
        cv2.imwrite(str(dest / f"{asset}.jpg"), img, [cv2.IMWRITE_JPEG_QUALITY, 90])
        tiles.append(cv2.resize(img, (448, 252), interpolation=cv2.INTER_AREA))
        log(f"survey {label}")
    while len(tiles) % 4:
        tiles.append(np.zeros_like(tiles[0]))
    sheet = np.vstack([np.hstack(tiles[i:i + 4]) for i in range(0, len(tiles), 4)])
    cv2.imwrite(str(dest / "sheet.jpg"), sheet, [cv2.IMWRITE_JPEG_QUALITY, 88])
    log(f"survey sheet: {dest / 'sheet.jpg'}")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--pilot", action="store_true", help="only " + ", ".join(PILOT))
    ap.add_argument("--reels", help="comma-separated reel names")
    ap.add_argument("--survey", action="store_true", help="write face boxes and masks to work/survey, no inference")
    ap.add_argument("--full", action="store_true", help="run the model on every frame, listening holds included")
    ap.add_argument("--force", action="store_true", help="render again even if the result is up to date")
    ap.add_argument("--batch", type=int, default=8)
    ap.add_argument("--precision", default="auto", choices=["auto", "fp32", "bf16", "fp16"])
    ap.add_argument("--test-shots", help="comma-separated shots: render only these, as test clips in work/tests")
    ap.add_argument("--set", help='JSON of face settings to try with --test-shots, e.g. {"detail_lo": 18}')
    ap.add_argument("--tag", default="test", help="suffix of the test clips written by --test-shots")
    ap.add_argument("--max-minutes", type=float, default=0, help="stop between reels after this long (resumable)")
    args = ap.parse_args()

    if args.set:
        if not args.test_shots:
            sys.exit("--set is for --test-shots; lasting settings belong in config/faces.json")
        OVERRIDE.update(json.loads(args.set))
    jobs = rows("jobs")
    if args.pilot:
        jobs = [j for j in jobs if j["reel"] in PILOT]
    if args.reels:
        want = set(args.reels.split(","))
        unknown = want - {j["reel"] for j in jobs}
        if unknown:
            sys.exit("unknown reels: " + ", ".join(sorted(unknown)))
        jobs = [j for j in jobs if j["reel"] in want]
    segs, turns = rows("segments"), rows("turns")
    shots = {s["shot"]: s for s in rows("shots")}

    if args.test_shots:
        from lipsync_batch import Engine
        eng = Engine(args.precision)
        by_reel = {j["reel"]: j for j in rows("jobs")}
        seg_of = {s["shot"]: s for s in segs}
        (ROOT / "work" / "tests").mkdir(parents=True, exist_ok=True)
        for name in args.test_shots.split(","):
            part = seg_of[name]
            j = by_reel[part["reel"]]
            c = face_cfg(j["reel"].split("_")[0])
            w, speech = weights_for(j["reel"], int(j["frames"]), segs, turns=turns, shots=shots, full=args.full)
            dest = ROOT / "work" / "tests" / f"{name}_{args.tag}.mp4"
            st = render_reel(eng, j, c, w, speech, args.batch, "test", args.full,
                             span=(int(part["in_f"]), int(part["out_f"])), dest=dest)
            log(f"test {name} ({j['reel']}) -> {dest.name}: {st['generatedFrames']} generated, motion={st['motion']:.2f} "
                f"sync={st['syncCorr']:+.2f} lag={st['bestLag']} {st['secondsPerGeneratedFrame']:.2f}s/f")
        return

    plan = []
    for j in jobs:
        c = face_cfg(j["reel"].split("_")[0])
        key = job_key(j, c, args.full)
        if args.survey or args.force or not up_to_date(j, key):
            plan.append((j, c, key))
    if not plan:
        print("All requested reels are up to date.")
        return

    from lipsync_batch import Engine
    t_load = time.time()
    eng = Engine(args.precision)
    log(f"models loaded on {eng.device_label} in {time.time() - t_load:.0f} s")
    if args.survey:
        survey(eng, [p[0] for p in plan])
        return

    todo = []
    for j, c, key in plan:
        w, speech = weights_for(j["reel"], int(j["frames"]), segs, turns=turns, shots=shots, full=args.full)
        todo.append((j, c, key, w, speech))
    total = sum(int((t[3] > 0).sum()) for t in todo)
    log(f"reels to render: {len(todo)} of {len(jobs)} requested, {total} frames through the model")
    (ROOT / "renders" / "v15").mkdir(parents=True, exist_ok=True)
    done, t0, failed = 0, time.time(), []
    for n, (j, c, key, w, speech) in enumerate(todo, 1):
        if args.max_minutes and (time.time() - t0) > args.max_minutes * 60:
            log(f"time limit reached after {n - 1} reels; run the same command again to continue")
            break
        try:
            st = render_reel(eng, j, c, w, speech, args.batch, key, args.full)
        except Exception as e:  # keep going: one bad portrait must not stop the batch
            failed.append(j["reel"])
            log(f"[{n}/{len(todo)}] {j['reel']} FAILED: {e}")
            continue
        done += st["generatedFrames"]
        rate = (time.time() - t0) / max(1, done)
        eta = (total - done) * rate
        log(f"[{n}/{len(todo)}] {j['reel']} {st['frames']}f ({st['generatedFrames']} generated) "
            f"motion={st['motion']:.2f} sync={st['syncCorr']:+.2f} lag={st['bestLag']} "
            f"{st['secondsPerGeneratedFrame']:.2f}s/f  ETA {int(eta // 3600)}h{int(eta % 3600 // 60):02d}m")
    if failed:
        sys.exit("failed reels: " + ", ".join(failed))


if __name__ == "__main__":
    main()
