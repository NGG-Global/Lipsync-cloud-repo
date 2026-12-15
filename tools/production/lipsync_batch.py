#!/usr/bin/env python3
"""npm run lipsync — generate the muted lip-sync clip of every dialogue line (MuseTalk v1.5).

  .venv/bin/python tools/production/lipsync_batch.py            # everything still missing (resumable)
  .venv/bin/python tools/production/lipsync_batch.py --test     # Phase-4 test clips -> out/lipsync_tests/
  .venv/bin/python tools/production/lipsync_batch.py --survey   # face detection overlays -> out/lipsync_tests/survey/
  .venv/bin/python tools/production/lipsync_batch.py --lines 6,19 --force

Models are loaded once. Face detection, VAE latents and blend masks are cached per image.
Only the mouth/jaw region of the intended face is changed; every other pixel is the source image.
Jaw-rig characters (Fazbear, Squidward, Nessie) are delegated to tools/production/jaw_rig.py.
Works on CUDA (fp16) and on CPU (bf16 on AMX/AVX512-BF16 CPUs, else fp32).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import sys
import time
import traceback
import warnings
from pathlib import Path

warnings.filterwarnings("ignore")
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from common import (CHARACTERS, DEFAULT_METHOD, FPS, OUT, ROOT, ClipWriter, char_key, clip_path,  # noqa: E402
                    has_audio, line_frames, load_timeline, nnn, probe_frames, read_status, wav_path,
                    write_status)

MUSETALK = ROOT / "MuseTalk"
FACES_CFG = ROOT / "config" / "lipsync_faces.json"
CACHE = ROOT / ".cache" / "lipsync"
LOG = OUT / "logs" / "lipsync.log"
PIPELINE_VERSION = "mt15-r5"
EASE = 2  # frames eased from/to the untouched still at both ends of a clip

# Phase 4: one representative line per MuseTalk character (id chosen for a clear, mid-length line)
TEST_SECONDS = 4.0


def log(msg: str) -> None:
    LOG.parent.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%H:%M:%S")
    print(f"[{stamp}] {msg}", flush=True)
    with open(LOG, "a", encoding="utf-8") as f:
        f.write(f"{time.strftime('%Y-%m-%d')} {stamp} {msg}\n")


def load_faces_cfg() -> dict:
    if FACES_CFG.is_file():
        return json.loads(FACES_CFG.read_text(encoding="utf-8"))
    return {"defaults": {}, "images": {}}


# Texture restoration: the still's fine detail is put back where the generated low frequencies are within
# DETAIL_LO levels of the still, fading out over DETAIL_RANGE more. Close-up faces (well above 256 px) need a
# wider tolerance, set per image as detail_lo / detail_range, or the mouth area looks soft next to sharp skin.
DETAIL_LO, DETAIL_RANGE = 4.0, 10.0


def image_cfg(cfg: dict, image: str) -> dict:
    c = {"method": DEFAULT_METHOD.get(char_key(image)), "bbox": None, "face_hint": None,
         "extra_margin": 10, "mask": "parse", "upper_boundary_ratio": 0.5, "cheek_width": 90,
         "ellipse": None, "feather": 0.10, "color_match": True, "detail": 1.0, "chroma_lock": 0.0,
         "detail_lo": DETAIL_LO, "detail_range": DETAIL_RANGE, "approved": True, "notes": ""}
    c.update(cfg.get("defaults", {}))
    c.update(cfg.get("characters", {}).get(char_key(image), {}))
    c.update(cfg.get("images", {}).get(image, {}))
    return c


def cfg_hash(c: dict) -> str:
    keys = ("method", "bbox", "face_hint", "extra_margin", "mask", "upper_boundary_ratio", "cheek_width",
            "ellipse", "feather", "color_match", "detail", "chroma_lock")
    blob = json.dumps({k: c.get(k) for k in keys}, sort_keys=True) + PIPELINE_VERSION
    extra = {k: c[k] for k, d in (("detail_lo", DETAIL_LO), ("detail_range", DETAIL_RANGE)) if c.get(k, d) != d}
    if extra:  # options added later only change the hash when they are actually used
        blob += json.dumps(extra, sort_keys=True)
    return hashlib.sha1(blob.encode()).hexdigest()[:12]


class Engine:
    """MuseTalk v1.5 models + per-image preprocessing cache."""

    def __init__(self, precision: str = "auto"):
        os.chdir(MUSETALK)  # upstream uses relative model/config paths
        sys.path.insert(0, str(MUSETALK))
        import numpy as np
        import torch
        self.np, self.torch = np, torch
        torch.manual_seed(1234)
        self.device = torch.device("cuda:0" if torch.cuda.is_available() else "cpu")
        if precision == "auto":
            if self.device.type == "cuda":
                precision = "fp16"
            else:
                flags = Path("/proc/cpuinfo").read_text() if Path("/proc/cpuinfo").exists() else ""
                precision = "bf16" if ("amx_bf16" in flags or "avx512_bf16" in flags) else "fp32"
        self.precision = precision
        self.device_label = f"{'cuda' if self.device.type == 'cuda' else 'cpu'}-{precision}"

        from musetalk.utils.utils import load_all_model
        from musetalk.utils.audio_processor import AudioProcessor
        from musetalk.utils.face_parsing import FaceParsing
        from transformers import WhisperModel
        import musetalk.utils.preprocessing as pre  # loads DWPose + S3FD

        self.pre = pre
        self.vae, self.unet, self.pe = load_all_model(
            unet_model_path="models/musetalkV15/unet.pth", vae_type="sd-vae",
            unet_config="models/musetalkV15/musetalk.json", device=self.device)
        if precision == "fp16":
            self.pe, self.vae.vae, self.unet.model = self.pe.half(), self.vae.vae.half(), self.unet.model.half()
        self.pe = self.pe.to(self.device)
        self.vae.vae = self.vae.vae.to(self.device).eval()
        self.unet.model = self.unet.model.to(self.device).eval()
        self.weight_dtype = self.unet.model.dtype
        self.timesteps = torch.tensor([0], device=self.device)
        self.audio = AudioProcessor(feature_extractor_path="models/whisper")
        self.whisper = WhisperModel.from_pretrained("models/whisper").to(self.device, dtype=self.weight_dtype).eval()
        self.whisper.requires_grad_(False)
        self.parsers = {}
        self.FaceParsing = FaceParsing
        self.images = {}

    # ---------- face geometry ----------
    def detect_faces(self, img_bgr):
        """All S3FD detections as [x1,y1,x2,y2,score], best first."""
        np = self.np
        dets = self.pre.fa.face_detector.detect_from_batch(img_bgr[None, ..., ::-1].copy())[0]
        dets = [list(map(float, d)) for d in dets]
        return sorted(dets, key=lambda d: -(d[4] * (d[2] - d[0]) * (d[3] - d[1])))

    def landmarks(self, img_bgr, face_box):
        """68 face landmarks from DWPose, run on a person box built around the chosen face."""
        np = self.np
        from mmpose.apis import inference_topdown
        from mmpose.structures import merge_data_samples
        h, w = img_bgr.shape[:2]
        x1, y1, x2, y2 = face_box[:4]
        fw, fh = x2 - x1, y2 - y1
        cx = (x1 + x2) / 2
        person = np.array([[max(0, cx - 2.2 * fw), max(0, y1 - 0.9 * fh), min(w, cx + 2.2 * fw), min(h, y2 + 3.0 * fh)]],
                          dtype=np.float32)
        res = merge_data_samples(inference_topdown(self.pre.model, img_bgr, bboxes=person, bbox_format="xyxy"))
        kp = res.pred_instances.keypoints[0][23:91]
        sc = res.pred_instances.keypoint_scores[0][23:91]
        return kp.astype(np.float32), float(sc.mean())

    def geometry(self, image: str, c: dict) -> dict:
        """Face box used by MuseTalk for one image (auto from landmarks, or the configured box)."""
        import cv2
        np = self.np
        src = CHARACTERS / image
        ck = hashlib.sha1(json.dumps([image, src.stat().st_size, c.get("face_hint"), c.get("bbox"),
                                      c.get("extra_margin"), PIPELINE_VERSION]).encode()).hexdigest()[:16]
        cache_file = CACHE / "geometry" / f"{ck}.json"
        if cache_file.is_file():  # detection is the slow part on CPU: reuse it across runs
            return json.loads(cache_file.read_text())
        img = cv2.imread(str(src))
        h, w = img.shape[:2]
        dets = self.detect_faces(img)
        chosen = None
        if c.get("face_hint") and dets:
            hx, hy = c["face_hint"]
            inside = [d for d in dets if d[0] <= hx <= d[2] and d[1] <= hy <= d[3]]
            chosen = inside[0] if inside else min(dets, key=lambda d: (((d[0] + d[2]) / 2 - hx) ** 2 + ((d[1] + d[3]) / 2 - hy) ** 2))
        elif dets:
            chosen = dets[0]
        g = {"image": image, "size": [w, h], "detections": [[round(v, 1) for v in d] for d in dets[:6]],
             "detected": chosen is not None, "source": None, "landmarkScore": None, "landmarks": None}
        lm = None
        seed_box = chosen[:4] if chosen else (c.get("bbox") or None)
        if seed_box:
            try:
                lm, score = self.landmarks(img, seed_box)
                g["landmarkScore"] = round(score, 3)
                g["landmarks"] = lm.round(1).tolist()
            except Exception as e:  # landmarks are optional when a manual box is configured
                g["landmarkError"] = str(e)
        if c.get("bbox"):
            x1, y1, x2, y2 = map(int, c["bbox"])
            g["source"] = "config"
        elif lm is not None:
            half_y = lm[29][1]                       # same rule as upstream get_landmark_and_bbox
            y2 = float(lm[:, 1].max())
            y1 = max(0.0, half_y - (y2 - half_y))
            x1, x2 = float(lm[:, 0].min()), float(lm[:, 0].max())
            x1, y1, x2, y2 = int(x1), int(y1), int(x2), int(y2)
            g["source"] = "landmarks"
        else:
            g["bbox"] = None
            return g
        y2 = min(h, y2 + int(c.get("extra_margin", 10)))
        x1, y1, x2 = max(0, x1), max(0, y1), min(w, x2)
        g["bbox"] = [x1, y1, x2, y2]
        cache_file.parent.mkdir(parents=True, exist_ok=True)
        cache_file.write_text(json.dumps(g))
        return g

    # ---------- per-image material ----------
    def parser(self, cheek: int):
        if cheek not in self.parsers:
            self.parsers[cheek] = self.FaceParsing(left_cheek_width=cheek, right_cheek_width=cheek)
        return self.parsers[cheek]

    def prepare_image(self, image: str, c: dict) -> dict:
        key = image + cfg_hash(c)
        if key in self.images:
            return self.images[key]
        import cv2
        from PIL import Image
        np, torch = self.np, self.torch
        g = self.geometry(image, c)
        if not g.get("bbox"):
            raise RuntimeError("no face found and no bbox configured")
        img = cv2.imread(str(CHARACTERS / image))
        h, w = img.shape[:2]
        x1, y1, x2, y2 = g["bbox"]
        if x2 - x1 < 24 or y2 - y1 < 24:
            raise RuntimeError(f"face box too small: {g['bbox']}")
        crop = cv2.resize(img[y1:y2, x1:x2], (256, 256), interpolation=cv2.INTER_LANCZOS4)
        torch.manual_seed(1234)
        latents = self.vae.get_latents_for_unet(crop)

        # expanded square around the face box (as upstream), clipped to the image
        xc, yc = (x1 + x2) // 2, (y1 + y2) // 2
        s = int(max(x2 - x1, y2 - y1) // 2 * 1.5)
        bx = [xc - s, yc - s, xc + s, yc + s]
        body = Image.fromarray(img[:, :, ::-1])
        large = body.crop(bx)
        size = large.size
        mask = np.zeros((size[1], size[0]), np.float32)
        ox, oy = x1 - bx[0], y1 - bx[1]
        fw, fh = x2 - x1, y2 - y1
        if "parse" in c["mask"]:
            seg = self.parser(int(c["cheek_width"]))(large, mode="jaw")
            seg = np.array(seg.resize(size), np.float32) / 255.0
            mask[oy:oy + fh, ox:ox + fw] = seg[oy:oy + fh, ox:ox + fw]
        if "ellipse" in c["mask"]:
            e = c.get("ellipse") or {}
            lm = np.array(g["landmarks"], np.float32) if g.get("landmarks") else None
            if all(k in e for k in ("cx", "cy", "rx", "ry")):
                ecx, ecy, erx, ery = e["cx"], e["cy"], e["rx"], e["ry"]
            elif lm is not None:
                mouth = lm[48:68]
                mw = float(mouth[:, 0].max() - mouth[:, 0].min())
                top = float(lm[33][1])                       # nose base
                bottom = float(lm[8][1]) + 6                 # chin
                ecx, ecy = float(mouth[:, 0].mean()), (top + bottom) / 2
                erx, ery = mw * e.get("wx", 0.95), (bottom - top) / 2 * e.get("hy", 1.0)
            else:
                ecx, ecy = (x1 + x2) / 2, y1 + fh * 0.72
                erx, ery = fw * 0.36, fh * 0.26
            ell = np.zeros_like(mask)
            cv2.ellipse(ell, (int(ecx - bx[0]), int(ecy - bx[1])), (max(2, int(erx)), max(2, int(ery))), 0, 0, 360, 1.0, -1)
            mask = ell if c["mask"] == "ellipse" else mask * ell
            keep = np.zeros_like(mask)
            keep[oy:oy + fh, ox:ox + fw] = 1
            mask *= keep
        top = int(size[1] * float(c["upper_boundary_ratio"]))
        mask[:top] = 0
        k = int(float(c["feather"]) * size[0] // 2 * 2) + 1
        mask = cv2.GaussianBlur(mask, (k, k), 0)

        # clip everything to the image bounds
        cx1, cy1, cx2, cy2 = max(0, bx[0]), max(0, bx[1]), min(w, bx[2]), min(h, bx[3])
        mask = mask[cy1 - bx[1]:cy2 - bx[1], cx1 - bx[0]:cx2 - bx[0]]
        ring = ((mask > 0.04) & (mask < 0.55)).astype(np.float32)
        orig_large = img[cy1:cy2, cx1:cx2].astype(np.float32)
        sigma = 1.0 + 2.0 * fw / 256.0   # scale of detail the 256 px generator cannot carry
        orig_blur = cv2.GaussianBlur(orig_large, (0, 0), sigma)
        ycc = cv2.cvtColor(img[cy1:cy2, cx1:cx2], cv2.COLOR_BGR2YCrCb).astype(np.float32)
        mat = {"geom": g, "img": img, "bbox": (x1, y1, x2, y2), "clip": (cx1, cy1, cx2, cy2),
               "mask": mask[..., None], "ring": ring, "ring_n": float(ring.sum()),
               "orig_large": orig_large, "latents": latents, "mask_area": float(mask.sum()),
               "sigma": sigma, "orig_blur": orig_blur, "orig_hf": orig_large - orig_blur,
               "orig_chroma": cv2.GaussianBlur(ycc[..., 1:], (0, 0), 1.5)}
        if mat["mask_area"] < 40:
            raise RuntimeError("blend mask is empty (face parsing found no mouth/jaw region): use mask='ellipse'")
        self.images[key] = mat
        return mat

    def composite(self, mat: dict, face_bgr, weight: float = 1.0, color_match: bool = True,
                  detail: float = 1.0, chroma_lock: float = 0.0,
                  detail_lo: float = DETAIL_LO, detail_range: float = DETAIL_RANGE):
        """Paste one generated 256x256 face into the source image through the cached mouth mask."""
        import cv2
        np = self.np
        x1, y1, x2, y2 = mat["bbox"]
        cx1, cy1, cx2, cy2 = mat["clip"]
        face = cv2.resize(face_bgr, (x2 - x1, y2 - y1), interpolation=cv2.INTER_AREA if (x2 - x1) < 256 else cv2.INTER_LANCZOS4)
        large = mat["orig_large"].copy()
        large[y1 - cy1:y2 - cy1, x1 - cx1:x2 - cx1] = face
        if color_match and mat["ring_n"] > 50:
            # remove frame-to-frame tone flicker: match the generated region to the still on the feather ring
            diff = ((mat["orig_large"] - large) * mat["ring"][..., None]).sum((0, 1)) / mat["ring_n"]
            large += np.clip(diff, -18, 18)
        if chroma_lock > 0:
            # keep the character's own colours (fur, makeup): generated luma, mostly original chroma
            ycc = cv2.cvtColor(np.clip(large, 0, 255).astype(np.uint8), cv2.COLOR_BGR2YCrCb).astype(np.float32)
            ycc[..., 1:] = ycc[..., 1:] * (1 - chroma_lock) + mat["orig_chroma"] * chroma_lock
            large = cv2.cvtColor(np.clip(ycc, 0, 255).astype(np.uint8), cv2.COLOR_YCrCb2BGR).astype(np.float32)
        if detail > 0:
            # texture restoration: where the generated low frequencies still match the still (skin that did
            # not move), put back the still's fine detail (scars, stubble, fur, cracked makeup)
            gb = cv2.GaussianBlur(large, (0, 0), mat["sigma"])
            low = cv2.GaussianBlur(np.abs(gb - mat["orig_blur"]).mean(2), (0, 0), mat["sigma"] * 1.5)
            keep = np.clip(1.0 - (low - detail_lo) / max(detail_range, 1e-3), 0, 1)[..., None] * detail
            large = large + keep * (mat["orig_hf"] - (large - gb))
        m = mat["mask"] * weight
        out = mat["orig_large"] * (1 - m) + large * m
        frame = mat["img"].copy()
        frame[cy1:cy2, cx1:cx2] = np.clip(out + 0.5, 0, 255).astype(np.uint8)
        return frame

    # ---------- generation ----------
    def faces_for_audio(self, wav: Path, latents, n_frames: int, batch: int, max_frames: int | None = None):
        """Yield generated 256x256 BGR faces, one per 25 fps frame of the wav."""
        torch = self.torch
        feats, length = self.audio.get_audio_feature(str(wav), weight_dtype=self.weight_dtype)
        with torch.no_grad():
            chunks = self.audio.get_whisper_chunk(feats, self.device, self.weight_dtype, self.whisper, length, fps=FPS,
                                                  audio_padding_length_left=2, audio_padding_length_right=2)
        total = min(len(chunks), n_frames, max_frames or n_frames)
        ctx = torch.autocast("cpu", dtype=torch.bfloat16) if self.precision == "bf16" else torch.autocast("cpu", enabled=False)
        for i in range(0, total, batch):
            wb = chunks[i:min(i + batch, total)].to(self.device)
            lb = latents.repeat(wb.shape[0], 1, 1, 1).to(self.device, dtype=self.weight_dtype)
            with torch.no_grad(), ctx:
                pred = self.unet.model(lb, self.timesteps, encoder_hidden_states=self.pe(wb)).sample
                recon = self.vae.decode_latents(pred)
            for f in recon:
                yield f

    def generate(self, line: dict, c: dict, out: Path, batch: int = 8, max_frames: int | None = None) -> dict:
        np = self.np
        mat = self.prepare_image(line["image"], c)
        n = line_frames(line) if max_frames is None else min(line_frames(line), max_frames)
        h, w = mat["img"].shape[:2]
        writer = ClipWriter(out, w, h)
        mx1, my1, mx2, my2 = mat["clip"]
        prev = None
        motion, dev = [], []
        k = 0
        for face in self.faces_for_audio(wav_path(line["id"]), mat["latents"], n, batch, max_frames):
            wgt = min(1.0, (k + 1) / (EASE + 1), (n - k) / (EASE + 1))
            frame = self.composite(mat, face, wgt, c.get("color_match", True), float(c.get("detail", 1.0)),
                                   float(c.get("chroma_lock", 0.0)), float(c.get("detail_lo", DETAIL_LO)),
                                   float(c.get("detail_range", DETAIL_RANGE)))
            writer.write(frame)
            region = frame[my1:my2, mx1:mx2].astype(np.int16)
            dev.append(float(np.abs(region - mat["orig_large"]).mean()))
            if prev is not None:
                motion.append(float(np.abs(region - prev).mean()))
            prev = region
            k += 1
        while k < n:  # whisper yields floor(len*fps) frames: finish on the still
            writer.write(mat["img"])
            dev.append(0.0)
            k += 1
        writer.close()
        return {"frames": n, "bbox": list(mat["bbox"]), "bboxSource": mat["geom"]["source"],
                "landmarkScore": mat["geom"]["landmarkScore"], "maskArea": round(mat["mask_area"]),
                "motion": round(float(np.mean(motion)) if motion else 0.0, 3), "_dev": dev}


def envelope(wav: Path, n: int):
    """RMS envelope of a wav at 25 fps (numpy only)."""
    import wave
    import numpy as np
    with wave.open(str(wav), "rb") as wf:
        a = np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16).astype(np.float32) / 32768
        hop = wf.getframerate() // FPS
    env = [float(np.sqrt(np.mean(a[i * hop:(i + 1) * hop] ** 2))) if (i + 1) * hop <= len(a) else 0.0 for i in range(n)]
    return np.array(env, np.float32)


def assess(m: dict, wav: Path) -> tuple[str, list]:
    """Automatic quality gate: pass / review / fail plus reasons."""
    import numpy as np
    dev = np.array(m.pop("_dev"), np.float32)
    env = envelope(wav, len(dev))
    notes = []
    corr = 0.0
    if len(dev) > 12 and dev.std() > 1e-6 and env.std() > 1e-6:
        sm = np.convolve(env, np.ones(3) / 3, mode="same")
        corr = float(np.corrcoef(dev, sm)[0, 1])
    m["syncCorr"] = round(corr, 3)
    m["deviation"] = round(float(dev.mean()), 3)
    q = "pass"
    if m["motion"] < 0.12:
        q, _ = "fail", notes.append("mouth region barely moves")
    elif len(dev) > 25 and corr < 0.10:
        q, _ = "review", notes.append("mouth movement weakly related to speech energy")
    if m.get("landmarkScore") is not None and m["landmarkScore"] < 0.45 and m["bboxSource"] == "landmarks":
        q = "review" if q == "pass" else q
        notes.append("low landmark confidence")
    return q, notes


def up_to_date(line: dict, c: dict) -> bool:
    st = read_status(line["id"])
    return bool(st and st.get("status") == "ok" and clip_path(line["id"]).is_file()
                and st.get("metrics", {}).get("configHash") == cfg_hash(c)
                and st.get("frames") == line_frames(line))


def run_batch(args, lines, cfg):
    todo, jaw, skipped = [], [], 0
    for l in lines:
        c = image_cfg(cfg, l["image"])
        if c["method"] == "jaw-rig":
            jaw.append(l)
        elif c["method"] == "static":
            write_status(l, status="ok", method="static", device=None, quality="n/a", approved=False,
                         fallback=c.get("notes") or "static still by configuration")
        elif not args.force and up_to_date(l, c):
            skipped += 1
        else:
            todo.append((l, c))
    total_f = sum(line_frames(l) for l, _ in todo)
    log(f"MuseTalk lines to generate: {len(todo)} ({total_f} frames), up to date: {skipped}, jaw-rig lines: {len(jaw)}")
    done_f, t0, failed = 0, time.time(), 0
    if todo:
        eng = Engine(args.precision)
        log(f"models loaded on {eng.device_label}")
        for i, (l, c) in enumerate(todo, 1):
            t1 = time.time()
            n = line_frames(l)
            try:
                m = eng.generate(l, c, clip_path(l["id"]), args.batch_size)
                frames, w, h, fps = probe_frames(clip_path(l["id"]))
                if frames != n or abs(fps - FPS) > 1e-6 or has_audio(clip_path(l["id"])):
                    raise RuntimeError(f"clip check failed: {frames} frames (expected {n}), {fps} fps")
                q, notes = assess(m, wav_path(l["id"]))
                m["configHash"] = cfg_hash(c)
                m["secondsPerFrame"] = round((time.time() - t1) / n, 3)
                if l["id"] in (146, 147):
                    q = "review" if q == "pass" else q
                    notes.append("lines 146/147 overlap in the master: driven by audio containing both voices (isolated stems not supplied)")
                if c.get("notes"):
                    notes.append(c["notes"])
                write_status(l, status="ok", method="musetalk-v1.5", device=eng.device_label,
                             file=f"lipsync/{nnn(l['id'])}.mp4", frames=frames, quality=q,
                             approved=bool(c.get("approved", True)) and q != "fail",
                             fallback=None, notes="; ".join(notes), metrics=m)
                done_f += n
                rate = (time.time() - t0) / max(done_f, 1)
                eta = (total_f - done_f) * rate
                log(f"[{i}/{len(todo)}] {nnn(l['id'])} {char_key(l['image']):9s} {n:4d}f {q:6s} sync={m['syncCorr']:+.2f} "
                    f"{m['secondsPerFrame']:.2f}s/f  ETA {int(eta // 3600)}h{int(eta % 3600 // 60):02d}m")
            except Exception as e:
                failed += 1
                write_status(l, status="failed", method="musetalk-v1.5", device=eng.device_label, quality="fail",
                             approved=False, notes=f"{type(e).__name__}: {e}")
                log(f"[{i}/{len(todo)}] {nnn(l['id'])} FAILED {type(e).__name__}: {e}")
                with open(LOG, "a", encoding="utf-8") as f:
                    f.write(traceback.format_exc())
            if args.max_minutes and (time.time() - t0) > args.max_minutes * 60:
                log("time budget reached: stopping (re-run to resume)")
                break
    if jaw and not args.no_jaw:
        try:
            import jaw_rig
            for l in jaw:
                try:
                    jaw_rig.generate_line(l, force=args.force)
                except Exception as e:
                    failed += 1
                    log(f"jaw-rig {nnn(l['id'])} FAILED {type(e).__name__}: {e}")
        except ImportError as e:
            log(f"jaw_rig module unavailable ({e}): jaw-rig lines not generated")
    try:
        import coverage_report
        coverage_report.main([])
    except Exception as e:
        log(f"coverage report not updated: {e}")
    return failed


def run_survey(cfg):
    """Draw detections, landmarks and the MuseTalk box for every MuseTalk image."""
    import cv2
    out = OUT / "lipsync_tests" / "survey"
    out.mkdir(parents=True, exist_ok=True)
    eng = Engine("fp32")
    t = load_timeline()
    images = sorted({l["image"] for l in t["lines"]})
    report = {}
    for image in images:
        c = image_cfg(cfg, image)
        if c["method"] != "musetalk":
            continue
        g = eng.geometry(image, c)
        img = cv2.imread(str(CHARACTERS / image))
        for d in g["detections"]:
            cv2.rectangle(img, (int(d[0]), int(d[1])), (int(d[2]), int(d[3])), (0, 200, 255), 1)
        for p in g.get("landmarks") or []:
            cv2.circle(img, (int(p[0]), int(p[1])), 1, (0, 255, 0), -1)
        if g.get("bbox"):
            x1, y1, x2, y2 = g["bbox"]
            cv2.rectangle(img, (x1, y1), (x2, y2), (0, 0, 255), 2)
            pad = int(max(x2 - x1, y2 - y1) * 0.6)
            crop = img[max(0, y1 - pad):y2 + pad, max(0, x1 - pad):x2 + pad]
        else:
            crop = cv2.resize(img, (768, 432))
        name = image.split("/")[1].replace(".jpg", "")
        cv2.imwrite(str(out / f"{name}.jpg"), cv2.resize(crop, (360, int(360 * crop.shape[0] / crop.shape[1]))))
        g.pop("landmarks", None)
        report[image] = g
        print(name, "detected" if g["detected"] else "NO FACE", g.get("bbox"), "lm", g.get("landmarkScore"), flush=True)
    (out / "survey.json").write_text(json.dumps(report, indent=1), encoding="utf-8")


def run_tests(args, cfg):
    """Phase 4: short test clip per (character, image) given by --test-lines or one default line per character."""
    import cv2
    import numpy as np
    t = load_timeline()
    by_id = {l["id"]: l for l in t["lines"]}
    if args.lines:
        ids = [int(x) for x in args.lines.split(",")]
    else:
        ids, seen = [], set()
        for l in t["lines"]:  # first line of 2.5-8 s per MuseTalk character
            k = char_key(l["image"])
            if image_cfg(cfg, l["image"])["method"] == "musetalk" and k not in seen and 2500 <= l["outMs"] - l["inMs"] <= 8000:
                seen.add(k)
                ids.append(l["id"])
    out = OUT / "lipsync_tests" / "musetalk"
    out.mkdir(parents=True, exist_ok=True)
    eng = Engine(args.precision)
    results = {}
    for i in ids:
        l = by_id[i]
        c = image_cfg(cfg, l["image"])
        tag = f"{char_key(l['image'])}_{nnn(i)}{args.tag}"
        clip = out / f"{tag}.mp4"
        try:
            t1 = time.time()
            m = eng.generate(l, c, clip, args.batch_size, max_frames=int(TEST_SECONDS * FPS))
            q, notes = assess(m, wav_path(i))
            m["secondsPerFrame"] = round((time.time() - t1) / m["frames"], 3)
            # contact sheet: original crop + 11 generated frames of the face region
            mat = eng.prepare_image(l["image"], c)
            x1, y1, x2, y2 = mat["bbox"]
            pad = int((x2 - x1) * 0.35)
            box = (max(0, x1 - pad), max(0, y1 - pad), x2 + pad, y2 + pad)
            cap = cv2.VideoCapture(str(clip))
            frames = []
            ok, f = cap.read()
            while ok:
                frames.append(f)
                ok, f = cap.read()
            pick = [mat["img"]] + [frames[j] for j in np.linspace(3, len(frames) - 4, 11).astype(int)]
            tiles = [cv2.resize(p[box[1]:box[3], box[0]:box[2]], (240, 240)) for p in pick]
            sheet = np.vstack([np.hstack(tiles[:6]), np.hstack(tiles[6:])])
            cv2.imwrite(str(out / f"{tag}_sheet.jpg"), sheet, [cv2.IMWRITE_JPEG_QUALITY, 90])
            results[tag] = {"line": i, "image": l["image"], "auto": q, "notes": notes, **m, "mask": c["mask"]}
            print(f"{tag}: {q} motion={m['motion']} sync={m['syncCorr']} bbox={m['bbox']} ({m['bboxSource']}) "
                  f"{m['secondsPerFrame']}s/f {notes}", flush=True)
        except Exception as e:
            results[tag] = {"line": i, "image": l["image"], "auto": "fail", "notes": [f"{type(e).__name__}: {e}"]}
            print(f"{tag}: FAILED {type(e).__name__}: {e}", flush=True)
    p = out / "results.json"
    old = json.loads(p.read_text()) if p.is_file() else {}
    old.update(results)
    p.write_text(json.dumps(old, ensure_ascii=False, indent=1), encoding="utf-8")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--test", action="store_true", help="Phase-4 test clips (first 4 s) into out/lipsync_tests/musetalk/")
    ap.add_argument("--survey", action="store_true", help="face detection overlays for every MuseTalk image")
    ap.add_argument("--lines", help="comma-separated line ids (default: all)")
    ap.add_argument("--characters", help="comma-separated character keys, e.g. scp,kramer")
    ap.add_argument("--priority", help="comma-separated line ids to generate first")
    ap.add_argument("--force", action="store_true", help="regenerate even if up to date")
    ap.add_argument("--no-jaw", action="store_true", help="skip the jaw-rig characters")
    ap.add_argument("--precision", choices=["auto", "fp32", "bf16", "fp16"], default="auto")
    ap.add_argument("--batch-size", type=int, default=8)
    ap.add_argument("--max-minutes", type=float, default=0, help="stop after this many minutes (resumable)")
    ap.add_argument("--tag", default="", help="suffix for test outputs")
    args = ap.parse_args()

    if not (MUSETALK / "models" / "musetalkV15" / "unet.pth").is_file():
        sys.exit("MuseTalk weights are missing. Run ./setup.sh first.")
    if not wav_path(1).is_file():
        sys.exit("Dialogue segments are missing. Run: npm run prepare")
    cfg = load_faces_cfg()
    if args.survey:
        return run_survey(cfg)
    if args.test:
        return run_tests(args, cfg)

    lines = load_timeline()["lines"]
    if args.lines:
        want = {int(x) for x in args.lines.split(",")}
        lines = [l for l in lines if l["id"] in want]
    if args.characters:
        want = set(args.characters.split(","))
        lines = [l for l in lines if char_key(l["image"]) in want]
    if args.priority:
        pri = [int(x) for x in args.priority.split(",")]
        lines = sorted(lines, key=lambda l: (pri.index(l["id"]) if l["id"] in pri else len(pri), l["id"]))
    failed = run_batch(args, lines, cfg)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
