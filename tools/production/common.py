"""Shared helpers for the Laila Lavan 1000 production tools (stdlib + numpy only).

Contract (see docs/LIPSYNC_CONTRACT.md):
  public/dialogue/NNN.wav          16 kHz mono PCM, exactly inMs..outMs of the master
  public/lipsync/NNN.mp4           muted H.264, 25 fps, source-image resolution (1536x864),
                                   frame k shows line time inMs + k*40 ms
  public/lipsync/status/NNN.json   one status record per generated line
  public/lipsync/manifest.json     merged view of all status records (built by coverage_report.py)
"""
from __future__ import annotations

import datetime as dt
import json
import math
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PUBLIC = ROOT / "public"
CHARACTERS = PUBLIC / "characters"
DIALOGUE = PUBLIC / "dialogue"
LIPSYNC = PUBLIC / "lipsync"
STATUS = LIPSYNC / "status"
MASTER_MP3 = PUBLIC / "Laila_Lavan_1000.mp3"
MASTER_WAV = PUBLIC / "audio" / "master.wav"
TIMELINE = ROOT / "timeline.json"
OUT = ROOT / "out"
FPS = 25
FRAME_MS = 1000 / FPS

# Character folder -> short key
CHAR_KEYS = {
    "01_SCP_Instructor": "scp", "02_Pennywise": "pennywise", "03_Freddy_Krueger": "krueger",
    "04_Freddy_Fazbear": "fazbear", "05_Jeff_the_Killer": "jeff", "06_John_Kramer": "kramer",
    "07_Squidward": "squidward", "08_Laughing_Jack": "jack", "09_Bigfoot": "bigfoot",
    "10_Nessie": "nessie", "11_Slender_Man": "slender", "12_Jason_Voorhees": "jason",
    "13_Art_the_Clown": "art", "14_Huggy_Wuggy": "huggy", "15_Tails_Doll": "tails",
}
# Never speech-driven (Phase 7)
SILENT = {"slender", "jason", "art", "huggy", "tails"}
# Default generation method per speaking character (config/lipsync_faces.json can override per image)
DEFAULT_METHOD = {
    "scp": "musetalk", "kramer": "musetalk", "pennywise": "musetalk", "krueger": "musetalk",
    "jeff": "musetalk", "bigfoot": "musetalk",
    # MuseTalk cannot represent these faces (animatronic, CGI squid, reptile, painted open-teeth grin)
    "fazbear": "jaw-rig", "squidward": "jaw-rig", "nessie": "jaw-rig", "jack": "jaw-rig",
}


def load_timeline() -> dict:
    return json.loads(TIMELINE.read_text(encoding="utf-8"))


def char_key(image: str) -> str:
    return CHAR_KEYS[image.split("/")[0]]


def nnn(line_id: int) -> str:
    return f"{int(line_id):03d}"


def line_frames(line: dict) -> int:
    """Number of 25 fps frames a lip-sync clip must have to cover the whole line."""
    return max(1, math.ceil((line["outMs"] - line["inMs"]) / FRAME_MS - 1e-9))


def wav_path(line_id: int) -> Path:
    return DIALOGUE / f"{nnn(line_id)}.wav"


def clip_path(line_id: int) -> Path:
    return LIPSYNC / f"{nnn(line_id)}.mp4"


def status_path(line_id: int) -> Path:
    return STATUS / f"{nnn(line_id)}.json"


def read_status(line_id: int) -> dict | None:
    p = status_path(line_id)
    if p.is_file():
        try:
            return json.loads(p.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            return None
    return None


def write_status(line: dict, **fields) -> dict:
    """Write public/lipsync/status/NNN.json. Required fields: status, method."""
    rec = {
        "id": line["id"], "speaker": line["speaker"], "character": char_key(line["image"]),
        "image": line["image"], "inMs": line["inMs"], "outMs": line["outMs"],
        "expectedFrames": line_frames(line),
        "status": "failed", "method": None, "device": None, "file": None, "frames": None,
        "quality": None, "approved": False, "fallback": None, "notes": "", "metrics": {},
        "generatedAt": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
    }
    rec.update(fields)
    STATUS.mkdir(parents=True, exist_ok=True)
    tmp = status_path(line["id"]).with_suffix(".tmp")
    tmp.write_text(json.dumps(rec, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(status_path(line["id"]))
    return rec


def bgr_to_yuv420p_bt709(frame):
    """Exact BGR (full range) -> planar YUV 4:2:0, BT.709 limited range, as bytes.

    Done here instead of in ffmpeg's scaler, whose rounding darkened frames by about 2 levels:
    the clip must match the still it replaces, otherwise the edit flickers when it switches.
    """
    import numpy as np
    f = frame.astype(np.float32)
    b, g, r = f[..., 0], f[..., 1], f[..., 2]
    luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
    y = 16.0 + luma * (219.0 / 255.0)
    cb = 128.0 + (b - luma) * (224.0 / 255.0 / 1.8556)
    cr = 128.0 + (r - luma) * (224.0 / 255.0 / 1.5748)
    h, w = y.shape
    cb = cb.reshape(h // 2, 2, w // 2, 2).mean((1, 3))
    cr = cr.reshape(h // 2, 2, w // 2, 2).mean((1, 3))
    q = lambda a: np.clip(np.rint(a), 0, 255).astype(np.uint8).tobytes()  # noqa: E731
    return q(y) + q(cb) + q(cr)


class ClipWriter:
    """Pipe BGR uint8 frames to ffmpeg -> muted H.264 clip (BT.709, yuv420p, 1 s GOP for fast seeking)."""

    def __init__(self, out: Path, width: int, height: int, fps: int = FPS, crf: int = 15):
        if width % 2 or height % 2:
            raise ValueError("clip size must be even")
        self.out = Path(out)
        self.tmp = self.out.with_suffix(".part.mp4")
        self.out.parent.mkdir(parents=True, exist_ok=True)
        self.n = 0
        tags = ["-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"]
        self.proc = subprocess.Popen(
            ["ffmpeg", "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "yuv420p", *tags,
             "-s", f"{width}x{height}", "-r", str(fps), "-i", "-", "-an",
             "-c:v", "libx264", "-preset", "medium", "-crf", str(crf), "-g", str(fps), "-pix_fmt", "yuv420p",
             *tags, "-movflags", "+faststart", str(self.tmp)],
            stdin=subprocess.PIPE)

    def write(self, frame_bgr) -> None:
        self.proc.stdin.write(bgr_to_yuv420p_bt709(frame_bgr))
        self.n += 1

    def close(self) -> int:
        self.proc.stdin.close()
        if self.proc.wait() != 0:
            raise RuntimeError(f"ffmpeg failed writing {self.out}")
        self.tmp.replace(self.out)
        return self.n


def probe_frames(path: Path) -> tuple[int, int, int, float]:
    """Return (frame_count, width, height, fps) of a video using ffprobe (counted, not estimated)."""
    r = subprocess.run(
        ["ffprobe", "-v", "error", "-count_frames", "-select_streams", "v:0", "-show_entries",
         "stream=nb_read_frames,width,height,r_frame_rate", "-of", "json", str(path)],
        capture_output=True, text=True, check=True)
    s = json.loads(r.stdout)["streams"][0]
    num, den = s["r_frame_rate"].split("/")
    return int(s["nb_read_frames"]), int(s["width"]), int(s["height"]), float(num) / float(den)


def has_audio(path: Path) -> bool:
    r = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries",
                        "stream=index", "-of", "csv=p=0", str(path)], capture_output=True, text=True)
    return bool(r.stdout.strip())


# ---------- automatic quality gate for MuseTalk clips ----------
GATE_VERSION = 2
GATE_NOTES = ("mouth region does not move", "little mouth movement, and it does not follow the voice",
              "mouth region barely moves", "mouth movement weakly related to speech energy", "low landmark confidence")


def musetalk_gate(metrics: dict, frames: int) -> tuple[str, list]:
    """pass / review / fail from the stored measurements of a clip, so the verdict can be re-derived later.

    motion    mean frame-to-frame change inside the composited mouth region (8-bit levels)
    syncCorr  correlation between the region's departure from the still and the line's loudness envelope
    Version 1 failed every clip with motion below 0.12. Short, quiet lines ("כן.") fell just under it although the
    mouth visibly follows the voice, so low motion now fails only when it is also unrelated to the voice.
    """
    motion = float(metrics.get("motion") or 0.0)
    corr = float(metrics.get("syncCorr") or 0.0)
    q, notes = "pass", []
    if motion < 0.05:
        q = "fail"
        notes.append(GATE_NOTES[0])
    elif motion < 0.12 and corr < 0.20:
        q = "fail"
        notes.append(GATE_NOTES[1])
    elif frames > 25 and corr < 0.10:
        q = "review"
        notes.append(GATE_NOTES[3])
    score = metrics.get("landmarkScore")
    if score is not None and score < 0.45 and metrics.get("bboxSource") == "landmarks":
        q = "review" if q == "pass" else q
        notes.append(GATE_NOTES[4])
    return q, notes
