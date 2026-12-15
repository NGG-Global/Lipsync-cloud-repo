#!/usr/bin/env python3
"""Audio-driven jaw rig for the characters MuseTalk cannot animate: Freddy Fazbear, Squidward, Nessie
and Laughing Jack (his painted open-teeth grin does not survive a human-face model).

Each source image gets a hand-placed rig (config/jaw_rigs.json: the geometry is data, not code) and the
line's own audio drives a jaw-open curve at 25 fps.

How a frame is built (only inside the rig's region; every other pixel is the source image):
  1. base      the untouched source image
  2. interior  a shaded dark mouth interior, shown in the area swept by the lip line
  3. jaw       the source pixels inside the jaw matte, moved by a displacement field:
               rotation about a hinge and/or a drop, multiplied by a weight map that is 0 at the
               "pins" (hinge joints, mouth corners, a pinned upper lip) and 1 in the rigid core
  4. protect   source pixels of things that sit in front of the jaw (Squidward's nose)

The drive curve follows the line's amplitude envelope (normalised per line), opens more for open vowels
than for sibilants, pulses on syllable onsets, closes fully in pauses and eases from/to the still over
the first and last two frames. Amount 0 returns the source image exactly.

Checks made for every clip (a failure writes a `failed` status record and the batch continues):
  - no pixel outside the rig's region differs from the source image (compared before encoding)
  - the closed pose is byte-identical to the source image
  - frame count, size and frame rate of the encoded clip (ffprobe)
  - frame 0 of the encoded clip, decoded with the exact BT.709 inverse, is not offset against the still

Frames are streamed to the encoder one at a time; the process stays below roughly 0.5 GB.

CLI
  jaw_rig.py --all                      every line of the jaw-rig characters -> public/lipsync/NNN.mp4
  jaw_rig.py --lines 9,12,50            selected lines
  jaw_rig.py --character nessie         one character (fazbear | squidward | nessie | jack)
  jaw_rig.py --test [--sheets]          one short line per image -> out/lipsync_tests/jaw_rig/ (no status)
  jaw_rig.py --poses [IMAGE_SUBSTRING]  rig overlay + fixed-opening pose strips for tuning the config
  --force                               regenerate even if the clip is up to date

Without --force a line is skipped when its clip exists and its status record is `ok` with the same rig
hash (metrics.rig_hash). Bump ENGINE_VERSION when the renderer itself changes.

Importable: generate_line(line, out_path=None, force=False) -> dict (the status record).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import subprocess
import sys
import time
from pathlib import Path

import cv2
import numpy as np
from scipy.io import wavfile
from scipy.signal import resample_poly

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import (CHARACTERS, FPS, OUT, ROOT, ClipWriter, char_key, clip_path, line_frames,  # noqa: E402
                    load_timeline, nnn, probe_frames, read_status, wav_path, write_status)

ENGINE_VERSION = "1.0"
CONFIG = ROOT / "config" / "jaw_rigs.json"
TEST_DIR = OUT / "lipsync_tests" / "jaw_rig"
RIG_CHARACTERS = ("fazbear", "squidward", "nessie", "jack")
MAX_RIGS_IN_MEMORY = 4        # rigs (with their pose caches) kept at once; the whole run stays well under 1 GB
MAX_ENCODE_OFFSET = 0.75      # mean level shift tolerated between frame 0 of the encoded clip and the still
POSE_LEVELS = 96          # openings are rendered on a 1/96 grid (sub-pixel steps) so poses can be cached
SUPERSAMPLE = 4           # anti-aliasing factor for rasterised masks

DRIVE_DEFAULTS = {
    "range_db": 30.0,        # loudness window below the line's own loud level that maps to 0..1
    "gate": 0.10,            # level under which the jaw is fully closed (pauses)
    "gamma": 0.75,           # <1 lifts quiet syllables
    "vowel_floor": 0.55,     # opening kept for closed vowels (low F1); open vowels reach 1.0
    "f1_lo_hz": 330.0, "f1_hi_hz": 680.0,
    "sibilant_cut": 0.6,     # how much high-frequency noise (s, sh, ts) reduces the opening
    "rhythm_depth": 0.35,    # share of the opening that follows syllable onsets (spectral flux)
    "pulse_decay_ms": 90.0,
    "attack_ms": 25.0, "release_ms": 55.0,
    "lead_ms": 10.0,         # the mouth leads the sound slightly
    "norm_percentile": 90.0, "norm_target": 0.9,   # per-line normalisation: quiet lines still articulate
    "close_below": 0.06,
    "servo_steps": 0,        # >0: quantise to N steps (animatronic)
    "smooth": 0.0,           # 0..1 extra 25 fps smoothing (heavy organic jaws)
    "close_amount": 0.0,     # open-mouth source poses: how far the jaw may close between syllables
}


# --------------------------------------------------------------------------------------------- utils
def _smoothstep(x):
    x = np.clip(x, 0.0, 1.0)
    return x * x * (3.0 - 2.0 * x)


def _hex_bgr(c) -> np.ndarray:
    if isinstance(c, str):
        c = c.lstrip("#")
        r, g, b = (int(c[i:i + 2], 16) for i in (0, 2, 4))
        return np.array([b, g, r], np.float32)
    r, g, b = c
    return np.array([b, g, r], np.float32)


def _densify(pts: np.ndarray, step: float = 1.5) -> np.ndarray:
    pts = np.asarray(pts, np.float32)
    out = [pts[:1]]
    for a, b in zip(pts[:-1], pts[1:]):
        n = max(1, int(math.ceil(float(np.linalg.norm(b - a)) / step)))
        t = (np.arange(1, n + 1, dtype=np.float32) / n)[:, None]
        out.append(a + (b - a) * t)
    return np.vstack(out)


def _poly_mask(polys, x0, y0, w, h) -> np.ndarray:
    """Anti-aliased coverage (0..1) of polygons given in image coordinates (pixel-centre convention)."""
    ss = SUPERSAMPLE
    m = np.zeros((h * ss, w * ss), np.uint8)
    ipolys = []
    for p in polys:
        q = (np.asarray(p, np.float32) - np.float32([x0, y0]) + 0.5) * ss - 0.5
        ipolys.append(np.round(q).astype(np.int32))
    cv2.fillPoly(m, ipolys, 255)
    return cv2.resize(m, (w, h), interpolation=cv2.INTER_AREA).astype(np.float32) / 255.0


def _line_distance(pts, x0, y0, w, h, ss: int = 1) -> np.ndarray:
    """Distance (px) of every ROI pixel to a polyline / point set.

    ss > 1 rasterises the line on a finer grid for sub-pixel accuracy; edges that are derived from the distance
    (the fade-in of the jaw layer along the lip line) would otherwise come out stair-stepped on sloped lines.
    """
    m = np.full((h * ss, w * ss), 255, np.uint8)
    q = np.round((np.asarray(pts, np.float32) - np.float32([x0, y0]) + 0.5) * ss - 0.5).astype(np.int32)
    if len(q) == 1:
        cv2.circle(m, tuple(int(v) for v in q[0]), 0, 0, -1)
    else:
        cv2.polylines(m, [q], False, 0, 1)
    if m.min() == 255:      # completely outside the ROI: fall back to analytic distance to the vertices
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        d = np.full((h, w), 1e9, np.float32)
        for px, py in np.asarray(pts, np.float32) - np.float32([x0, y0]):
            d = np.minimum(d, np.hypot(xx - px, yy - py))
        return d
    d = cv2.distanceTransform(m, cv2.DIST_L2, 5)
    if ss > 1:
        d = cv2.resize(d, (w, h), interpolation=cv2.INTER_AREA) / ss
    return d


def load_config() -> dict:
    return json.loads(CONFIG.read_text(encoding="utf-8"))


def rig_hash(cfg: dict, image: str, line_id: int | None = None) -> str:
    """Hash of everything that changes the pixels or the status of a clip made with this rig (and this line's override)."""
    ck = char_key(image)
    img = CHARACTERS / image
    blob = {"engine": ENGINE_VERSION, "defaults": cfg.get("defaults", {}), "character": cfg.get("characters", {}).get(ck, {}),
            "rig": cfg["rigs"].get(image), "image_bytes": img.stat().st_size if img.is_file() else None,
            "override": cfg.get("line_overrides", {}).get(str(line_id), {}) if line_id is not None else {}}
    return hashlib.sha1(json.dumps(blob, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()[:16]


# ----------------------------------------------------------------------------------------------- rig
class JawRig:
    """One image's rig: precomputed mattes and weights, render(amount) -> full BGR frame."""

    def __init__(self, image: str, cfg: dict):
        self.image = image
        self.rig = rig = cfg["rigs"][image]
        self.src = cv2.imread(str(CHARACTERS / image), cv2.IMREAD_COLOR)
        if self.src is None:
            raise FileNotFoundError(f"cannot read {CHARACTERS / image}")
        H, W = self.src.shape[:2]
        self.H, self.W = H, W
        self.lip = np.asarray(rig["lip_line"], np.float32)
        self.outline = np.asarray(rig["jaw_outline"], np.float32)
        mo = rig.get("motion", {})
        self.pivot = np.asarray(mo.get("pivot", self.lip[0].tolist()), np.float32)
        self.max_angle = math.radians(float(mo.get("max_angle_deg", 0.0)))
        self.drop = np.asarray(mo.get("drop_px", [0.0, 0.0]), np.float32)
        self.min_amount = -abs(float(mo.get("close_travel", 0.0)))   # how far below 0 the pose may go
        matte = rig.get("matte", {})
        self.feather = float(matte.get("feather_px", 1.0))
        inter = rig.get("interior", {})
        self.inter = inter

        # --- region of interest: the jaw polygon in the closed and the fully open pose, padded
        poly = np.vstack([self.lip, self.outline])
        ext = [poly, self._rigid(poly, 1.0)]
        if self.min_amount < 0:
            ext.append(self._rigid(poly, self.min_amount))
        for p in rig.get("protect", []):
            ext.append(np.asarray(p, np.float32))
        allp = np.vstack(ext)
        pad = int(rig.get("roi_pad", 14))
        self.x0 = max(0, int(math.floor(allp[:, 0].min())) - pad)
        self.y0 = max(0, int(math.floor(allp[:, 1].min())) - pad)
        self.x1 = min(W, int(math.ceil(allp[:, 0].max())) + pad + 1)
        self.y1 = min(H, int(math.ceil(allp[:, 1].max())) + pad + 1)
        self.w, self.h = self.x1 - self.x0, self.y1 - self.y0
        self.src_roi = self.src[self.y0:self.y1, self.x0:self.x1].astype(np.float32)
        yy, xx = np.mgrid[self.y0:self.y1, self.x0:self.x1].astype(np.float32)
        self.gx, self.gy = xx, yy

        # --- weight map: 0 at the pins (hinge joints, mouth corners, pinned lip), 1 in the rigid core
        wmap = np.ones((self.h, self.w), np.float32)
        for pin in rig.get("pins", []):
            d = _line_distance(pin["points"], self.x0, self.y0, self.w, self.h)
            lo = float(pin.get("min_weight", 0.0))
            wmap *= lo + (1.0 - lo) * _smoothstep((d - float(pin.get("hold_px", 0.0))) / max(1e-3, float(pin["falloff_px"])))
        self.weight = wmap
        self.has_pins = bool(rig.get("pins"))

        # --- jaw matte
        a0 = _poly_mask([np.vstack([self.lip, self.outline])], self.x0, self.y0, self.w, self.h)
        if self.feather > 0:
            a0 = cv2.GaussianBlur(a0, (0, 0), self.feather)
        self.alpha_full = a0
        inset = self.inset = float(matte.get("lip_inset_px", 1.2))
        if inset > 0:       # fade the moving edge in from the lip line itself, so no rim of upper-lip pixels travels with the jaw
            a0 = a0 * np.clip(_line_distance(_densify(self.lip), self.x0, self.y0, self.w, self.h, SUPERSAMPLE) / inset, 0.0, 1.0)
        self.alpha0 = a0

        # --- optional clean plate: background inpainted behind the jaw, shown where the jaw's silhouette retreats.
        # Not used by the shipped rigs (their silhouettes only advance); inpainting can pick up nearby highlights,
        # so check the result visually before enabling matte.reveal_background for a rig.
        self.plate = None
        if matte.get("reveal_background"):
            hole = cv2.dilate((a0 > 0.02).astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)))
            self.plate = cv2.inpaint(self.src[self.y0:self.y1, self.x0:self.x1], hole, 4, cv2.INPAINT_TELEA).astype(np.float32)

        # --- protect matte (drawn last, always the source)
        prot = rig.get("protect", [])
        if prot:
            p = _poly_mask(prot, self.x0, self.y0, self.w, self.h)
            self.protect = cv2.GaussianBlur(p, (0, 0), float(matte.get("protect_feather_px", 0.7)))[..., None]
        else:
            self.protect = None

        # --- interior
        self.lip_dense = _densify(self.lip, 1.5)
        self.d_top = _line_distance(self.lip_dense, self.x0, self.y0, self.w, self.h, SUPERSAMPLE)
        self.lip_w = cv2.remap(self.weight, self.lip_dense[:, 0] - self.x0, self.lip_dense[:, 1] - self.y0,
                               cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE).reshape(-1)
        self.has_interior = bool(self.lip_w.max() > 0.02)
        top = inter.get("top", "auto")
        if top == "auto":   # colour of the existing seam: darkest quarter of the pixels along the lip line
            q = np.round(self.lip_dense[self.lip_w > 0.5 * self.lip_w.max()]).astype(int) if self.has_interior else np.round(self.lip_dense).astype(int)
            px = self.src[np.clip(q[:, 1], 0, H - 1), np.clip(q[:, 0], 0, W - 1)].astype(np.float32)
            lum = px @ np.float32([0.114, 0.587, 0.299])
            self.c_top = px[lum <= np.percentile(lum, 25)].mean(axis=0) * float(inter.get("top_gain", 0.8))
        else:
            self.c_top = _hex_bgr(top)
        self.c_floor = _hex_bgr(inter.get("floor", "#2a1614"))
        rng = np.random.default_rng(20261)       # fixed seed: the grain is part of the rig, not random per run
        g = rng.standard_normal((self.h, self.w)).astype(np.float32)
        fine = cv2.GaussianBlur(g, (0, 0), float(inter.get("grain_px", 1.2)))
        coarse = cv2.GaussianBlur(g, (0, 0), 5.0)
        self.grain = 0.6 * fine / (fine.std() + 1e-6) + 0.4 * coarse / (coarse.std() + 1e-6)
        self.mottle = coarse / (coarse.std() + 1e-6)         # slow blotches: keeps a larger cavity from reading as a flat slab
        # position along the lip line (0..1) of the nearest lip point: the interior stays dark near both ends
        arc = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(self.lip_dense, axis=0), axis=1))])
        arc /= max(1e-6, arc[-1])
        m = np.full((self.h, self.w), 255, np.uint8)
        cv2.polylines(m, [np.round(self.lip_dense - np.float32([self.x0, self.y0])).astype(np.int32)], False, 0, 1)
        if m.min() == 0:
            _, labels = cv2.distanceTransformWithLabels(m, cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL)
            zy, zx = np.nonzero(m == 0)
            pts = np.stack([zx + self.x0, zy + self.y0], axis=1).astype(np.float32)
            d2 = ((pts[:, None, :] - self.lip_dense[None, ::2, :]) ** 2).sum(axis=2)
            lut = np.zeros(int(labels.max()) + 1, np.float32)
            lut[labels[zy, zx]] = arc[::2][np.argmin(d2, axis=1)]
            s_map = lut[labels]
        else:
            s_map = np.full((self.h, self.w), 0.5, np.float32)
        e = float(inter.get("end_fade", 0.10))
        self.end_fade = (_smoothstep(s_map / e) * _smoothstep((1.0 - s_map) / e)).astype(np.float32) if e > 0 else np.ones_like(s_map)
        # optional soft ends of the cavity itself (fractions of the lip length at its first / last point): for a lip line
        # that stops inside the face, so the cavity does not end in a square cut
        ea0, ea1 = inter.get("end_alpha_fade", [0.0, 0.0])
        self.end_alpha = np.ones_like(s_map)
        if ea0 > 0:
            self.end_alpha = self.end_alpha * _smoothstep(s_map / ea0)
        if ea1 > 0:
            self.end_alpha = self.end_alpha * _smoothstep((1.0 - s_map) / ea1)
        self.end_alpha = self.end_alpha.astype(np.float32)

        self._cache: dict[int, np.ndarray] = {}
        self.allowed = None
        self.allowed = self._build_allowed()

    # ---- geometry
    def _rigid(self, pts: np.ndarray, amount: float) -> np.ndarray:
        th = self.max_angle * amount
        c, s = math.cos(th), math.sin(th)
        r = pts - self.pivot
        return np.stack([c * r[:, 0] - s * r[:, 1], s * r[:, 0] + c * r[:, 1]], axis=1) + self.pivot + self.drop * amount

    def _forward(self, pts: np.ndarray, amount: float) -> np.ndarray:
        """Where source points end up (weights applied)."""
        w = cv2.remap(self.weight, pts[:, 0] - self.x0, pts[:, 1] - self.y0, cv2.INTER_LINEAR,
                      borderMode=cv2.BORDER_REPLICATE).reshape(-1, 1)
        return pts + w * (self._rigid(pts, amount) - pts)

    def _backward_map(self, amount: float):
        """For every ROI output pixel, the source coordinate that lands on it (fixed-point inversion)."""
        th = self.max_angle * amount
        c, s = math.cos(th), math.sin(th)
        tx, ty = (self.drop * amount).tolist()
        px, py = self.pivot.tolist()
        sx, sy = self.gx.copy(), self.gy.copy()
        for _ in range(8 if self.has_pins else 5):
            w = cv2.remap(self.weight, sx - self.x0, sy - self.y0, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE) \
                if self.has_pins else 1.0
            rx, ry = sx - px, sy - py
            sx = self.gx - w * ((c * rx - s * ry) - rx + tx)
            sy = self.gy - w * ((s * rx + c * ry) - ry + ty)
        return sx, sy

    # ---- rendering
    def _render_roi(self, amount: float, enforce: bool = True):
        sx, sy = self._backward_map(amount)
        jaw = cv2.remap(self.src, sx, sy, cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE).astype(np.float32)
        alpha = cv2.remap(self.alpha0, sx - self.x0, sy - self.y0, cv2.INTER_LINEAR,
                          borderMode=cv2.BORDER_CONSTANT, borderValue=0)
        out = self.src_roi.copy()
        if self.plate is not None:                                 # background where the jaw has moved away
            out += (self.plate - out) * (self.alpha0 * (1.0 - alpha))[..., None]
        m_int = None
        if self.has_interior and amount > 0:
            it = self.inter
            moved = self._forward(self.lip_dense, amount)
            ring = [self.lip_dense, moved[::-1]]
            notch = float(it.get("end_notch", 0.0))      # open ends (lip line reaching the silhouette) get a "<" notch
            if notch > 0:
                ring = []
                a, b = self.lip_dense[0], moved[0]
                if self.lip_w[0] > 0.3:
                    t = self.lip_dense[min(4, len(self.lip_dense) - 1)] - a
                    ring.append(((a + b) / 2 + t / (np.linalg.norm(t) + 1e-6) * notch * np.linalg.norm(b - a))[None])
                ring += [self.lip_dense]
                a, b = self.lip_dense[-1], moved[-1]
                if self.lip_w[-1] > 0.3:
                    t = self.lip_dense[max(0, len(self.lip_dense) - 5)] - a
                    ring.append(((a + b) / 2 + t / (np.linalg.norm(t) + 1e-6) * notch * np.linalg.norm(b - a))[None])
                ring += [moved[::-1]]
            m_int = _poly_mask([np.vstack(ring)], self.x0, self.y0, self.w, self.h)
            m_int = cv2.GaussianBlur(m_int, (0, 0), float(it.get("edge_px", 0.8)))
            d_bot = _line_distance(moved, self.x0, self.y0, self.w, self.h, SUPERSAMPLE)
            # the jaw layer fades in over the first pixels below its lip edge; the cavity must reach under that fade,
            # otherwise the un-moved source shows through as a thin line along the lowered lip
            under = cv2.remap(self.alpha_full, sx - self.x0, sy - self.y0, cv2.INTER_LINEAR,
                              borderMode=cv2.BORDER_CONSTANT, borderValue=0)
            under *= _smoothstep(self.inset + 2.5 - d_bot) * _smoothstep(np.hypot(self.gx - sx, self.gy - sy) / 1.5)
            m_int = np.clip(m_int + under, 0.0, 1.0) * self.end_alpha
            gap = self.d_top + d_bot + 1e-3
            opened = _smoothstep((gap - 2.0) / float(it.get("full_gap_px", 12.0)))
            # dark cavity; only a soft band just above the lower lip (wet inner lip / gum) catches some light
            band = np.exp(-d_bot / float(it.get("floor_px", 5.0))) * _smoothstep(d_bot / 1.5)
            shade = float(it.get("top_shade_px", 0.0))     # keep the glow off the upper edge (blends into an existing dark seam)
            if shade > 0:
                band = band * _smoothstep(self.d_top / shade)
            depth = 0.35 * _smoothstep(self.d_top / float(it.get("shadow_px", 8.0)))        # upper lip shades the top of the cavity
            lit = (float(it.get("floor_strength", 1.0)) * band + float(it.get("ambient", 0.25)) * depth) * opened * self.end_fade
            mottle = float(it.get("mottle", 0.0))
            if mottle > 0:
                lit = lit * np.clip(1.0 + mottle * self.mottle, 0.0, 2.0)
            col = self.c_top[None, None] + (self.c_floor - self.c_top)[None, None] * np.clip(lit, 0, 1)[..., None]
            col *= (1.0 + float(it.get("grain", 0.04)) * self.grain)[..., None]
            out += (np.clip(col, 0, 255) - out) * m_int[..., None]
            sh = float(it.get("jaw_shadow", 0.0))          # upper lip's shadow falling onto the lowered jaw
            if sh > 0:
                jaw *= (1.0 - sh * opened * np.exp(-d_bot / float(it.get("jaw_shadow_px", 5.0))))[..., None]
        out += (jaw - out) * alpha[..., None]
        if self.protect is not None:
            out += (self.src_roi - out) * self.protect
        out8 = np.clip(np.rint(out), 0, 255).astype(np.uint8)
        touched = alpha > 0.004
        if m_int is not None:
            touched |= m_int > 0.004
        src8 = self.src[self.y0:self.y1, self.x0:self.x1]
        if enforce and self.allowed is not None:
            out8 = np.where(self.allowed[..., None], out8, src8)
        return out8, touched

    def _build_allowed(self) -> np.ndarray:
        """Pixels the rig may ever change: everything the jaw or the interior can cover, slightly dilated."""
        acc = np.zeros((self.h, self.w), bool)
        levels = np.linspace(self.min_amount, 1.0, 13)
        for a in levels:
            if abs(a) < 1e-6:
                continue
            _, t = self._render_roi(float(a), enforce=False)
            acc |= t
        acc = cv2.dilate(acc.astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7))) > 0
        return acc

    def quantise(self, amount: float) -> int:
        return int(round(float(np.clip(amount, self.min_amount, 1.0)) * POSE_LEVELS))

    def render_roi(self, amount: float) -> np.ndarray:
        k = self.quantise(amount)
        if k not in self._cache:
            self._cache[k] = self._render_roi(k / POSE_LEVELS)[0]
        return self._cache[k]

    def render(self, amount: float) -> np.ndarray:
        """Full frame for a jaw amount (0 = exactly the source image, 1 = fully open)."""
        frame = self.src.copy()
        if self.quantise(amount) != 0:
            frame[self.y0:self.y1, self.x0:self.x1] = self.render_roi(amount)
        return frame

    def allowed_full(self) -> np.ndarray:
        m = np.zeros((self.H, self.W), bool)
        m[self.y0:self.y1, self.x0:self.x1] = self.allowed
        return m


_RIGS: dict[str, JawRig] = {}


def get_rig(image: str, cfg: dict | None = None) -> JawRig:
    cfg = cfg or load_config()
    key = image + "@" + rig_hash(cfg, image)
    if key not in _RIGS:
        if image not in cfg["rigs"]:
            raise KeyError(f"no jaw rig configured for {image}")
        while len(_RIGS) >= MAX_RIGS_IN_MEMORY:     # each rig keeps a cache of rendered poses; bound the footprint
            _RIGS.pop(next(iter(_RIGS)))
        _RIGS[key] = JawRig(image, cfg)
    else:
        _RIGS[key] = _RIGS.pop(key)                 # most recently used last
    return _RIGS[key]


# -------------------------------------------------------------------------------------- drive signal
def drive_params(cfg: dict, image: str) -> dict:
    d = dict(DRIVE_DEFAULTS)
    d.update(cfg.get("defaults", {}).get("drive", {}))
    d.update(cfg.get("characters", {}).get(char_key(image), {}).get("drive", {}))
    d.update(cfg["rigs"][image].get("drive", {}))
    return d


def analyse_wav(path: Path) -> dict:
    """100 Hz speech features of a dialogue wav (deterministic, numpy/scipy only)."""
    sr, x = wavfile.read(str(path))
    if x.ndim > 1:
        x = x.mean(axis=1)
    x = x.astype(np.float32) / (32768.0 if x.dtype.kind in "iu" or np.abs(x).max() > 1.5 else 1.0)
    if sr != 16000:
        x = resample_poly(x, 16000, sr).astype(np.float32)
        sr = 16000
    hop, win, nfft = 160, 400, 512
    n = max(1, int(math.ceil(len(x) / hop)))
    xp = np.pad(x, (win // 2, win // 2 + hop * n), mode="constant")
    idx = np.arange(n)[:, None] * hop + np.arange(win)[None]
    spec = np.abs(np.fft.rfft(xp[idx] * np.hanning(win)[None], nfft, axis=1)) ** 2          # (n, 257)
    f = np.fft.rfftfreq(nfft, 1.0 / sr)

    def band(lo, hi):
        return spec[:, (f >= lo) & (f < hi)].sum(axis=1)

    e_all = band(80, 7600) + 1e-12
    db = 10.0 * np.log10(e_all)
    amp = np.sqrt(e_all)
    lowsel = (f >= 200) & (f < 1100)
    e_low = spec[:, lowsel].sum(axis=1) + 1e-12
    f1 = (spec[:, lowsel] * f[lowsel][None]).sum(axis=1) / e_low       # centroid of the F1 region
    hf = band(3500, 8001) / e_all                                       # sibilance share
    # spectral flux on 22 log-spaced bands -> syllable onsets
    edges = np.geomspace(100, 7000, 23)
    bands = np.stack([band(a, b) for a, b in zip(edges[:-1], edges[1:])], axis=1)
    lb = np.log1p(bands / (np.percentile(bands, 95) + 1e-12) * 100.0)
    flux = np.zeros(n, np.float32)
    flux[2:] = np.maximum(0.0, lb[2:] - lb[:-2]).sum(axis=1)
    flux /= (np.percentile(flux, 95) + 1e-9)
    return {"db": db, "amp": amp, "f1": f1, "hf": hf, "low_share": e_low / e_all, "flux": flux, "n": n, "seconds": len(x) / sr}


def _onsets(flux: np.ndarray) -> list[int]:
    on, last = [], -100
    for i in range(1, len(flux) - 1):
        a, b = max(0, i - 10), min(len(flux), i + 11)
        if flux[i] >= flux[max(0, i - 3):i + 4].max() and flux[i] > 0.25 + flux[a:b].mean() and i - last >= 9:
            on.append(i)
            last = i
    return on


def jaw_curve(wav: Path, n_frames: int, p: dict) -> tuple[np.ndarray, dict]:
    """Jaw amount per 25 fps frame (0 closed .. 1 open; may dip below 0 for open-mouth source poses)."""
    ft = analyse_wav(wav)
    db, n = ft["db"], ft["n"]
    peak = float(db.max())
    stats = {"peak_db": round(peak, 1), "audio_s": round(ft["seconds"], 3)}
    if peak < -70.0 or n_frames < 3:                       # digital silence, or too short to move
        return np.zeros(n_frames, np.float32), {**stats, "silent": True, "peak": 0.0, "mean_open": 0.0, "onsets": 0}
    loud = db > peak - 40.0
    ref = float(np.percentile(db[loud], 90))                # the line's own loud level (dB): used for the pause gate
    gate_level = np.clip((db - (ref - p["range_db"])) / p["range_db"], 0.0, 1.1)
    # opening follows the amplitude envelope relative to the line's own loud level: syllable nuclei open the jaw,
    # the dips between syllables close it; gamma < 1 keeps quiet syllables articulate
    level = np.clip(ft["amp"] / float(np.percentile(ft["amp"][loud], 92)), 0.0, 1.25) ** p["gamma"]
    vowel = p["vowel_floor"] + (1.0 - p["vowel_floor"]) * _smoothstep((ft["f1"] - p["f1_lo_hz"]) / (p["f1_hi_hz"] - p["f1_lo_hz"]))
    sib = 1.0 - p["sibilant_cut"] * _smoothstep((ft["hf"] - 0.25) / 0.35)
    target = level * vowel * sib
    onsets = _onsets(ft["flux"])
    pulse = np.zeros(n, np.float32)
    tau = p["pulse_decay_ms"] / 10.0
    for o in onsets:
        t = np.arange(max(0, o - 1), n)
        pulse[t] = np.maximum(pulse[t], np.exp(-np.maximum(0, t - o) / tau))
    target = target * ((1.0 - p["rhythm_depth"]) + p["rhythm_depth"] * pulse)
    target[gate_level < p["gate"]] = 0.0                    # pauses close the jaw completely
    # attack / release smoothing at 100 Hz
    ka, kr = 1.0 - math.exp(-10.0 / p["attack_ms"]), 1.0 - math.exp(-10.0 / p["release_ms"])
    sm = np.zeros(n, np.float32)
    y = 0.0
    for i in range(n):
        y += (target[i] - y) * (ka if target[i] > y else kr)
        sm[i] = y
    # 25 fps: frame k shows line time k*40 ms; look at [k*40 - lead, k*40 + 40) ms
    lead = int(round(p["lead_ms"] / 10.0))
    curve = np.zeros(n_frames, np.float32)
    lev25 = np.zeros(n_frames, np.float32)
    for k in range(n_frames):
        a, b = max(0, 4 * k - lead), min(n, 4 * k + 4)
        if a < b:
            seg = sm[a:b]
            curve[k] = 0.65 * seg.mean() + 0.35 * seg.max()
            lev25[k] = level[a:b].mean()
    nz = curve[curve > 0.02]
    if len(nz):
        curve = np.clip(curve * (p["norm_target"] / max(1e-6, float(np.percentile(nz, p["norm_percentile"])))), 0.0, 1.0)
    if p["smooth"] > 0 and n_frames >= 3:
        s = p["smooth"]
        pad = np.pad(curve, 1, mode="edge")
        curve = (1 - s) * curve + s * (0.25 * pad[:-2] + 0.5 * pad[1:-1] + 0.25 * pad[2:])
    curve[curve < p["close_below"]] = 0.0
    steps = int(p["servo_steps"])
    if steps > 0:                                           # animatronic: discrete servo positions with hysteresis
        q = np.zeros_like(curve)
        cur = 0
        for k in range(n_frames):
            v = curve[k] * steps
            if v <= 0:
                cur = 0
            elif abs(v - cur) > 0.62:
                cur = int(round(v))
            q[k] = cur / steps
        curve = q
    active = np.zeros(n_frames, np.float32)
    if p["close_amount"] > 0:                               # open-mouth pose: close a little between syllables
        talk = (curve > 0).astype(np.float32)
        r = 3
        pad = np.pad(talk, r, mode="constant")
        talk = np.array([pad[i:i + 2 * r + 1].max() for i in range(n_frames)], np.float32)
        pad = np.pad(talk, 2, mode="constant")
        active = np.array([pad[i:i + 5].mean() for i in range(n_frames)], np.float32)
        curve = curve * (1.0 + p["close_amount"]) - p["close_amount"] * active
    # the first and last 2 frames ease from/to the untouched still
    ramp = np.ones(n_frames, np.float32)
    ramp[0] = ramp[-1] = 0.0
    if n_frames >= 4:
        ramp[1] = ramp[-2] = 0.5
    curve = (curve * ramp).astype(np.float32)
    moving = curve[np.abs(curve) > 1e-3]
    corr = float(np.corrcoef(curve, lev25)[0, 1]) if curve.std() > 1e-6 and lev25.std() > 1e-6 else 0.0
    stats.update({"ref_db": round(ref, 1), "onsets": len(onsets), "peak": round(float(curve.max()), 3),
                  "mean_open": round(float(np.abs(curve).mean()), 3),
                  "closed_frames": int((np.abs(curve) < 1e-3).sum()), "moving_frames": int(len(moving)),
                  "env_corr": round(corr, 3), "silent": False})
    stats["_level25"] = lev25
    return curve, stats


# --------------------------------------------------------------------------------------- generation
def _line_overrides(cfg: dict, line_id: int) -> dict:
    return cfg.get("line_overrides", {}).get(str(line_id), {})


def render_clip(line: dict, out: Path, cfg: dict) -> dict:
    """Render one line to `out`. Returns metrics (raises on any error)."""
    image = line["image"]
    rig = get_rig(image, cfg)
    n = line_frames(line)
    curve, stats = jaw_curve(wav_path(line["id"]), n, drive_params(cfg, image))
    stats.pop("_level25", None)
    curve = np.clip(curve, rig.min_amount, 1.0)
    allowed = rig.allowed_full()
    outside_max, changed = 0, np.zeros((rig.H, rig.W), bool)
    t0 = time.time()
    writer = ClipWriter(out, rig.W, rig.H)
    try:
        for k in range(n):
            frame = rig.render(float(curve[k]))
            if rig.quantise(float(curve[k])) != 0:
                diff = np.any(frame != rig.src, axis=2)
                changed |= diff
                if diff[~allowed].any():
                    outside_max = max(outside_max, int(np.abs(frame.astype(np.int16) - rig.src)[~allowed].max()))
            writer.write(frame)
        written = writer.close()
    except Exception:
        try:
            writer.proc.kill()
        except Exception:
            pass
        raise
    if outside_max != 0:
        raise RuntimeError(f"pixels outside the rig region changed (max diff {outside_max})")
    if not (rig.render(0.0) == rig.src).all():
        raise RuntimeError("closed pose is not identical to the source image")
    frames, w, h, fps = probe_frames(out)
    if written != n or frames != n or (w, h) != (rig.W, rig.H) or abs(fps - FPS) > 1e-6:
        raise RuntimeError(f"clip check failed: {frames} frames {w}x{h} @{fps}, expected {n} frames {rig.W}x{rig.H} @{FPS}")
    enc = encode_check(out, rig.src)
    if abs(enc["encode_offset"]) > MAX_ENCODE_OFFSET:
        raise RuntimeError(f"encoded clip is offset against the still by {enc['encode_offset']} levels (limit {MAX_ENCODE_OFFSET})")
    ys, xs = np.nonzero(changed)
    bbox = [int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1] if len(xs) else None
    return {"rig_hash": rig_hash(cfg, image, line["id"]), "engine": ENGINE_VERSION, **stats,
            "changed_bbox": bbox, "changed_px": int(changed.sum()), "outside_diff_max": outside_max, **enc,
            "render_s": round(time.time() - t0, 2), "frames": frames, "_curve": curve}


def generate_line(line: dict, out_path: Path | str | None = None, force: bool = False,
                  write_record: bool | None = None, cfg: dict | None = None) -> dict:
    """Generate the jaw-rig clip of one dialogue line.

    out_path=None writes public/lipsync/NNN.mp4 and its status record (unless write_record=False).
    Returns the status record (also for skipped or failed lines); never raises for a bad line.
    """
    cfg = cfg or load_config()
    lid = int(line["id"])
    image = line["image"]
    record = out_path is None if write_record is None else bool(write_record)
    out = Path(out_path) if out_path is not None else clip_path(lid)
    ck = char_key(image)
    fallback = cfg.get("characters", {}).get(ck, {}).get("fallback")
    n = line_frames(line)

    def fail(reason: str) -> dict:
        fields = dict(status="failed", method="jaw-rig", device="cpu", file=None, frames=None, quality="fail",
                      approved=False, fallback=fallback, notes=reason, metrics={})
        return write_status(line, **fields) if record else {"id": lid, **fields}

    if ck not in RIG_CHARACTERS:    # never touch the status record of a line that belongs to another method
        return {"id": lid, "status": "failed", "method": "jaw-rig", "device": "cpu", "file": None, "frames": None,
                "quality": "fail", "approved": False, "fallback": None, "notes": f"{ck} is not a jaw-rig character", "metrics": {}}
    try:
        if image not in cfg.get("rigs", {}):
            return fail(f"no rig configured for {image}")
        h = rig_hash(cfg, image, lid)
        if record and not force and out.is_file():
            st = read_status(lid)
            if st and st.get("status") == "ok" and st.get("method") == "jaw-rig" and st.get("metrics", {}).get("rig_hash") == h \
                    and st.get("frames") == n:
                return {**st, "skipped": True}
        if not wav_path(lid).is_file():
            return fail(f"missing audio {wav_path(lid).name}")
        m = render_clip(line, out, cfg)
        m.pop("_curve", None)
        qa = dict(cfg["rigs"][image].get("qa", {}))
        qa.update(_line_overrides(cfg, lid))
        quality = qa.get("quality", "review")
        notes = "; ".join(s for s in [cfg["rigs"][image].get("qa", {}).get("notes", ""), _line_overrides(cfg, lid).get("notes", "")] if s)
        if m.get("silent"):
            notes = (notes + "; " if notes else "") + "no speech energy in the wav: clip is the still"
        fields = dict(status="ok", method="jaw-rig", device="cpu",
                      file=f"lipsync/{nnn(lid)}.mp4" if out_path is None else str(out),
                      frames=m["frames"], quality=quality, approved=bool(qa.get("approved", False)),
                      fallback=fallback, notes=notes, metrics={k: v for k, v in m.items() if k != "frames"})
        return write_status(line, **fields) if record else {"id": lid, **fields}
    except Exception as e:      # one bad line must not stop the batch
        return fail(f"{type(e).__name__}: {e}")


def rig_lines(cfg: dict, character: str | None = None, ids: set[int] | None = None) -> list[dict]:
    out = []
    for line in load_timeline()["lines"]:
        if not line.get("image"):
            continue
        ck = char_key(line["image"])
        if ck not in RIG_CHARACTERS or (character and ck != character) or (ids is not None and line["id"] not in ids):
            continue
        out.append(line)
    return out


# ------------------------------------------------------------------------------------- QA utilities
def _label(img, text, org=(8, 22), scale=0.6):
    cv2.putText(img, text, org, cv2.FONT_HERSHEY_SIMPLEX, scale, (0, 0, 0), 4, cv2.LINE_AA)
    cv2.putText(img, text, org, cv2.FONT_HERSHEY_SIMPLEX, scale, (255, 255, 255), 1, cv2.LINE_AA)
    return img


def _view_box(rig: JawRig, margin: float = 0.35):
    mx, my = int(rig.w * margin) + 20, int(rig.h * margin) + 20
    return max(0, rig.x0 - mx), max(0, rig.y0 - my), min(rig.W, rig.x1 + mx), min(rig.H, rig.y1 + my)


def _crop(frame, box, width):
    x0, y0, x1, y1 = box
    c = frame[y0:y1, x0:x1]
    s = width / c.shape[1]
    return cv2.resize(c, (width, int(round(c.shape[0] * s))), interpolation=cv2.INTER_CUBIC if s > 1 else cv2.INTER_AREA)


def rig_overlay(rig: JawRig, width: int = 1500) -> np.ndarray:
    """Zoomed source with the rig geometry drawn on it (for tuning the JSON)."""
    box = _view_box(rig, 0.15)
    x0, y0, x1, y1 = box
    s = width / (x1 - x0)
    img = _crop(rig.src, box, width)

    def tr(p):
        return np.round((np.asarray(p, np.float32) - np.float32([x0, y0]) + 0.5) * s).astype(np.int32)

    step = 20 if s < 6 else 10
    for gx in range((x0 // step + 1) * step, x1, step):
        cv2.line(img, (int((gx - x0) * s), 0), (int((gx - x0) * s), img.shape[0]), (90, 90, 90), 1)
        if gx % (step * 2) == 0:
            cv2.putText(img, str(gx), (int((gx - x0) * s) + 2, 12), cv2.FONT_HERSHEY_SIMPLEX, 0.4, (0, 255, 255), 1, cv2.LINE_AA)
    for gy in range((y0 // step + 1) * step, y1, step):
        cv2.line(img, (0, int((gy - y0) * s)), (img.shape[1], int((gy - y0) * s)), (90, 90, 90), 1)
        cv2.putText(img, str(gy), (2, int((gy - y0) * s) - 2), cv2.FONT_HERSHEY_SIMPLEX, 0.4, (0, 255, 255), 1, cv2.LINE_AA)
    for p in rig.rig.get("protect", []):
        cv2.polylines(img, [tr(p)], True, (255, 0, 255), 1, cv2.LINE_AA)
    cv2.polylines(img, [tr(rig.outline)], False, (0, 255, 0), 1, cv2.LINE_AA)
    cv2.polylines(img, [tr(rig.lip)], False, (0, 0, 255), 1, cv2.LINE_AA)
    for i, p in enumerate(tr(rig.outline)):
        cv2.circle(img, tuple(int(v) for v in p), 3, (0, 255, 0), -1)
        cv2.putText(img, str(i), (int(p[0]) + 4, int(p[1]) + 12), cv2.FONT_HERSHEY_SIMPLEX, 0.35, (0, 255, 0), 1, cv2.LINE_AA)
    for i, p in enumerate(tr(rig.lip)):
        cv2.circle(img, tuple(int(v) for v in p), 3, (0, 0, 255), -1)
        cv2.putText(img, str(i), (int(p[0]) + 4, int(p[1]) - 5), cv2.FONT_HERSHEY_SIMPLEX, 0.35, (0, 0, 255), 1, cv2.LINE_AA)
    for pin in rig.rig.get("pins", []):
        q = tr(pin["points"])
        if len(q) > 1:
            cv2.polylines(img, [q], False, (255, 128, 0), 1, cv2.LINE_AA)
        for p in q:
            cv2.circle(img, tuple(int(v) for v in p), 5, (255, 128, 0), 1, cv2.LINE_AA)
    pv = tr([rig.pivot])[0]
    cv2.drawMarker(img, tuple(int(v) for v in pv), (0, 255, 255), cv2.MARKER_CROSS, 16, 2)
    return img


def pose_strip(rig: JawRig, levels=(0.0, 0.33, 0.66, 1.0), width: int = 760) -> np.ndarray:
    box = _view_box(rig, 0.25)
    tiles = []
    for a in levels:
        t = _crop(rig.render(a), box, width)
        tiles.append(_label(t, f"amount {a:.2f}"))
    diff = np.any(rig.render(1.0) != rig.src, axis=2).astype(np.uint8) * 255
    d = cv2.cvtColor(_crop(diff, box, width), cv2.COLOR_GRAY2BGR)
    al = _crop((rig.allowed_full().astype(np.uint8) * 90), box, width)
    d[..., 2] = np.maximum(d[..., 2], al)
    tiles.append(_label(d, "changed px at 1.00 (white) / allowed region (red)"))
    while len(tiles) % 2:
        tiles.append(np.zeros_like(tiles[0]))
    rows = [np.hstack(tiles[i:i + 2]) for i in range(0, len(tiles), 2)]
    return np.vstack(rows)


def _yuv420_to_bgr_bt709(buf: bytes, w: int, h: int) -> np.ndarray:
    """Exact inverse of common.bgr_to_yuv420p_bt709 (BT.709, limited range; chroma replicated 2x2)."""
    a = np.frombuffer(buf, np.uint8)
    y = a[:w * h].reshape(h, w).astype(np.float32)
    cb = a[w * h:w * h + (w // 2) * (h // 2)].reshape(h // 2, w // 2).astype(np.float32)
    cr = a[w * h + (w // 2) * (h // 2):].reshape(h // 2, w // 2).astype(np.float32)
    cb = np.repeat(np.repeat(cb, 2, axis=0), 2, axis=1) - 128.0
    cr = np.repeat(np.repeat(cr, 2, axis=0), 2, axis=1) - 128.0
    luma = (y - 16.0) * (255.0 / 219.0)
    b = luma + cb * (1.8556 * 255.0 / 224.0)
    r = luma + cr * (1.5748 * 255.0 / 224.0)
    g = (luma - 0.2126 * r - 0.0722 * b) / 0.7152
    return np.clip(np.rint(np.stack([b, g, r], axis=2)), 0, 255).astype(np.uint8)


def read_clip_frames(path: Path, indices, size: tuple[int, int] | None = None) -> dict[int, np.ndarray]:
    """Decode selected frames of a clip to BGR.

    ffmpeg hands over the decoded 4:2:0 planes untouched and the conversion is done here with the exact BT.709
    limited-range inverse of the writer; OpenCV's VideoCapture uses another matrix and shows a false offset.
    """
    if size is None:
        _, w, h, _ = probe_frames(path)
    else:
        w, h = size
    want = sorted(set(int(i) for i in indices))
    if not want:
        return {}
    fsize = w * h * 3 // 2
    proc = subprocess.Popen(["ffmpeg", "-v", "error", "-i", str(path), "-frames:v", str(want[-1] + 1),
                             "-f", "rawvideo", "-pix_fmt", "yuv420p", "-"], stdout=subprocess.PIPE)
    out, k = {}, 0
    try:
        while k <= want[-1]:
            buf = proc.stdout.read(fsize)
            if len(buf) < fsize:
                break
            if k in want:
                out[k] = _yuv420_to_bgr_bt709(buf, w, h)
            k += 1
    finally:
        proc.stdout.close()
        proc.wait()
    return out


def encode_check(clip: Path, src: np.ndarray) -> dict:
    """Frame 0 of every clip is the closed pose, i.e. the still: measure what the encode did to it (8-bit levels)."""
    f0 = read_clip_frames(clip, [0], (src.shape[1], src.shape[0])).get(0)
    if f0 is None:
        raise RuntimeError("could not decode frame 0 of the clip")
    d = f0.astype(np.float32) - src.astype(np.float32)
    return {"encode_offset": round(float(d.mean()), 3), "encode_mae": round(float(np.abs(d).mean()), 3)}


def contact_sheet(rig: JawRig, clip: Path, curve: np.ndarray, title: str) -> np.ndarray:
    """Closed / half-open / fully open frames decoded from the encoded clip + enlarged mouth crops + diff mask."""
    n = len(curve)
    i_open = int(np.argmax(curve))
    i_half = int(np.argmin(np.abs(curve - 0.5 * curve[i_open])))
    zeros = [i for i in range(2, n) if abs(curve[i]) < 1e-3]
    i_closed = zeros[len(zeros) // 2] if zeros else 0
    fr = read_clip_frames(clip, [i_closed, i_half, i_open])
    box = _view_box(rig, 0.3)
    cw = 520
    top, bot = [], []
    for name, i in (("closed", i_closed), ("half", i_half), ("open", i_open)):
        f = fr[i]
        top.append(_label(cv2.resize(f, (cw, int(cw * rig.H / rig.W)), interpolation=cv2.INTER_AREA), f"{name}: frame {i}, amount {curve[i]:.2f}"))
        bot.append(_label(_crop(f, box, cw), f"{name} (decoded clip, mouth crop)"))
    raw = rig.render(float(curve[i_open]))
    diff = np.any(raw != rig.src, axis=2)
    dm = np.zeros((rig.H, rig.W, 3), np.uint8)
    dm[..., :] = (rig.src * 0.25).astype(np.uint8)
    dm[diff] = (255, 255, 255)
    cv2.rectangle(dm, (rig.x0, rig.y0), (rig.x1, rig.y1), (0, 0, 255), 2)
    top.append(_label(cv2.resize(dm, (cw, int(cw * rig.H / rig.W)), interpolation=cv2.INTER_AREA), "changed pixels at max opening (white)"))
    dec = fr[i_open].astype(np.int16) - rig.src.astype(np.int16)
    amp = np.clip(np.abs(dec).max(axis=2) * 6, 0, 255).astype(np.uint8)
    bot.append(_label(cv2.cvtColor(_crop(amp, box, cw), cv2.COLOR_GRAY2BGR), "|decoded open - source| x6"))
    hb = max(b.shape[0] for b in bot)
    bot = [cv2.copyMakeBorder(b, 0, hb - b.shape[0], 0, 0, cv2.BORDER_CONSTANT) for b in bot]
    sheet = np.vstack([np.hstack(top), np.hstack(bot)])
    bar = np.zeros((30, sheet.shape[1], 3), np.uint8)
    _label(bar, title, (8, 21), 0.6)
    return np.vstack([bar, sheet])


def curve_plot(line: dict, cfg: dict, out: Path) -> None:
    """Jaw curve against the loudness envelope for one line (does the motion follow the audio?)."""
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    n = line_frames(line)
    curve, st = jaw_curve(wav_path(line["id"]), n, drive_params(cfg, line["image"]))
    ft = analyse_wav(wav_path(line["id"]))
    t100 = np.arange(ft["n"]) * 0.01
    t25 = np.arange(n) * 0.04
    loud = ft["db"] > ft["db"].max() - 40.0
    lev = np.clip(ft["amp"] / float(np.percentile(ft["amp"][loud], 92)), 0, 1.25)
    fig, ax = plt.subplots(figsize=(13, 3.6), dpi=100)
    ax.fill_between(t100, 0, lev, color="#b9c7d8", label="amplitude envelope (100 Hz, line-normalised)")
    ax.plot(t100, np.clip(ft["hf"], 0, 1), color="#d08a2e", lw=0.8, label="sibilance share")
    ax.step(t25, curve, where="post", color="#c0262d", lw=1.8, label="jaw amount (25 fps)")
    ax.set_xlim(0, max(t25[-1] + 0.04, t100[-1])); ax.set_ylim(-0.45, 1.15)
    ax.set_xlabel("line time (s)"); ax.set_title(f"line {nnn(line['id'])}  {line['image']}  corr(env, jaw)={st.get('env_corr')}  onsets={st.get('onsets')}")
    ax.legend(loc="upper right", fontsize=8, ncol=3); ax.grid(alpha=0.3)
    fig.tight_layout(); out.parent.mkdir(parents=True, exist_ok=True); fig.savefig(out); plt.close(fig)


# ---------------------------------------------------------------------------------------------- CLI
def _stem(image: str) -> str:
    return Path(image).stem


def run_poses(cfg: dict, pattern: str) -> int:
    d = TEST_DIR / "rig"
    d.mkdir(parents=True, exist_ok=True)
    for image in cfg["rigs"]:
        if pattern and pattern.lower() not in image.lower():
            continue
        rig = get_rig(image, cfg)
        cv2.imwrite(str(d / f"{_stem(image)}_rig.png"), rig_overlay(rig))
        cv2.imwrite(str(d / f"{_stem(image)}_poses.png"), pose_strip(rig))
        print(f"poses  {image}  roi=({rig.x0},{rig.y0})-({rig.x1},{rig.y1})  allowed_px={int(rig.allowed.sum())}"
              f"  -> {d / (_stem(image) + '_poses.png')}", flush=True)
    return 0


def run_test(cfg: dict, sheets: bool, only: str = "") -> int:
    lines = {l["id"]: l for l in load_timeline()["lines"]}
    bad = 0
    for image, r in cfg["rigs"].items():
        if only and only.lower() not in image.lower():
            continue
        line = lines[int(r["test_line"])]
        if line["image"] != image:
            print(f"test   {image}: test_line {r['test_line']} uses {line['image']}", flush=True)
            bad += 1
            continue
        out = TEST_DIR / f"{_stem(image)}_L{nnn(line['id'])}.mp4"
        t0 = time.time()
        try:
            m = render_clip(line, out, cfg)
        except Exception as e:
            print(f"test   {image}: FAILED {type(e).__name__}: {e}", flush=True)
            bad += 1
            continue
        curve = m.pop("_curve")
        print(f"test   {nnn(line['id'])}  {image}  frames={m['frames']}  peak={m['peak']}  mean={m['mean_open']}  corr={m['env_corr']}"
              f"  changed_bbox={m['changed_bbox']}  outside_diff={m['outside_diff_max']}  {time.time() - t0:.1f}s  -> {out}", flush=True)
        if sheets:
            rig = get_rig(image, cfg)
            sd = TEST_DIR / "sheets"
            sd.mkdir(parents=True, exist_ok=True)
            cv2.imwrite(str(sd / f"{_stem(image)}_sheet.png"), contact_sheet(rig, out, curve, f"{image}  line {nnn(line['id'])}"))
            cv2.imwrite(str(sd / f"{_stem(image)}_poses.png"), pose_strip(rig))
            curve_plot(line, cfg, sd / f"{_stem(image)}_curve_L{nnn(line['id'])}.png")
    return 1 if bad else 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--all", action="store_true", help="every line of the jaw-rig characters")
    ap.add_argument("--lines", help="comma-separated line ids, e.g. 9,12,50")
    ap.add_argument("--character", choices=RIG_CHARACTERS)
    ap.add_argument("--test", action="store_true", help="one short line per image -> out/lipsync_tests/jaw_rig/ (no status records)")
    ap.add_argument("--sheets", action="store_true", help="with --test: also write contact sheets and curve plots")
    ap.add_argument("--poses", nargs="?", const="", metavar="IMAGE", help="write rig overlays and fixed-opening pose strips")
    ap.add_argument("--force", action="store_true", help="regenerate even when the clip is up to date")
    a = ap.parse_args(argv)
    cfg = load_config()
    if a.poses is not None:
        return run_poses(cfg, a.poses)
    if a.test:
        return run_test(cfg, a.sheets, a.character or "")
    if not (a.all or a.lines or a.character):
        ap.error("choose --all, --lines, --character, --test or --poses")
    ids = {int(s) for s in a.lines.split(",") if s.strip()} if a.lines else None
    todo = rig_lines(cfg, a.character, ids)
    if ids:
        for missing in sorted(ids - {l["id"] for l in todo}):
            print(f"line {nnn(missing)}: not a line of a jaw-rig character, ignored", flush=True)
    done = skipped = failed = 0
    t_all = time.time()
    for i, line in enumerate(todo, 1):
        t0 = time.time()
        rec = generate_line(line, force=a.force, cfg=cfg)
        tag = "skip" if rec.get("skipped") else rec["status"]
        skipped += tag == "skip"
        done += tag == "ok"
        failed += tag == "failed"
        m = rec.get("metrics", {})
        print(f"[{i}/{len(todo)}] {nnn(line['id'])} {char_key(line['image']):9s} {_stem(line['image']):20s} {tag:6s} "
              f"frames={rec.get('frames')} quality={rec.get('quality')} approved={rec.get('approved')} "
              f"peak={m.get('peak')} corr={m.get('env_corr')} {time.time() - t0:.1f}s"
              + (f"  {rec.get('notes')}" if tag == "failed" else ""), flush=True)
    import resource
    print(f"jaw-rig: {done} generated, {skipped} up to date, {failed} failed, {time.time() - t_all:.0f}s, "
          f"peak memory {resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024:.0f} MB", flush=True)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
