#!/usr/bin/env python3
"""Merge public/lipsync/status/*.json into the manifest and write the lip-sync coverage report.

Outputs
  public/lipsync/manifest.json       what the Remotion edit reads
  out/lipsync_coverage.md / .csv     one row per dialogue line (Phase 11 report)
Runs on the Python standard library. Re-checks every clip on disk, so the report states what exists
now, not what a generator claimed earlier.
"""
from __future__ import annotations

import csv
import datetime as dt
import json
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import (FPS, GATE_NOTES, LIPSYNC, OUT, ROOT, char_key, clip_path, has_audio, line_frames,  # noqa: E402
                    load_timeline, musetalk_gate, nnn, probe_frames, read_status, write_status)


def tc(ms: int) -> str:
    return f"{ms // 60000:02d}:{ms % 60000 / 1000:06.3f}"


def image_approved(cfg: dict, image: str) -> bool:
    """The 'approved' switch of config/lipsync_faces.json (images > characters > defaults; default True)."""
    v = True
    for scope in (cfg.get("defaults", {}), cfg.get("characters", {}).get(char_key(image), {}),
                  cfg.get("images", {}).get(image, {})):
        v = scope.get("approved", v)
    return bool(v)


def regate(l: dict, st: dict, cfg: dict) -> dict:
    """Re-derive the automatic verdict of a MuseTalk clip from its stored measurements (no regeneration).

    Keeps status records in step with the current gate definition in common.py. Jaw-rig records are judged by
    their own generator and are left alone.
    """
    if st.get("status") != "ok" or st.get("method") != "musetalk-v1.5" or not st.get("metrics"):
        return st
    q, gate_notes = musetalk_gate(st["metrics"], int(st.get("frames") or 0))
    approved = q != "fail" and image_approved(cfg, l["image"])
    if q == st.get("quality") and approved == bool(st.get("approved")):
        return st
    kept = [n for n in (st.get("notes") or "").split("; ") if n and n not in GATE_NOTES]
    fields = {k: v for k, v in st.items() if k not in ("id", "speaker", "character", "image", "inMs", "outMs",
                                                       "expectedFrames")}
    fields.update(quality=q, approved=approved, notes="; ".join(gate_notes + kept))
    write_status(l, **fields)
    return read_status(l["id"]) or st


def main(argv=None):
    t = load_timeline()
    faces_cfg = ROOT / "config" / "lipsync_faces.json"
    cfg = json.loads(faces_cfg.read_text(encoding="utf-8")) if faces_cfg.is_file() else {}
    records, rows = {}, []
    for l in t["lines"]:
        st = regate(l, read_status(l["id"]) or {}, cfg)
        clip = clip_path(l["id"])
        rec = {"id": l["id"], "speaker": l["speaker"], "character": char_key(l["image"]), "image": l["image"],
               "inMs": l["inMs"], "outMs": l["outMs"], "expectedFrames": line_frames(l),
               "status": st.get("status", "missing"), "method": st.get("method"), "device": st.get("device"),
               "file": None, "frames": None, "quality": st.get("quality"), "approved": False,
               "fallback": st.get("fallback"), "notes": st.get("notes", ""), "metrics": st.get("metrics", {}),
               "generatedAt": st.get("generatedAt")}
        problems = []
        if st.get("status") == "ok" and st.get("method") != "static":
            if not clip.is_file():
                problems.append("status says ok but the clip file is missing")
            else:
                try:
                    frames, w, h, fps = probe_frames(clip)
                    rec["frames"], rec["file"] = frames, f"lipsync/{nnn(l['id'])}.mp4"
                    if frames != rec["expectedFrames"]:
                        problems.append(f"{frames} frames, expected {rec['expectedFrames']}")
                    if abs(fps - FPS) > 1e-6:
                        problems.append(f"{fps} fps")
                    if (w, h) != (1536, 864):
                        problems.append(f"size {w}x{h}")
                    if has_audio(clip):
                        problems.append("clip has an audio track")
                except Exception as e:  # unreadable clip
                    problems.append(f"unreadable clip: {e}")
        if problems:
            rec["status"], rec["quality"] = "failed", "fail"
            rec["notes"] = "; ".join(filter(None, [rec["notes"], *problems]))
        rec["approved"] = bool(st.get("approved")) and rec["status"] == "ok" and rec["file"] is not None
        records[nnn(l["id"])] = rec
        rows.append(rec)

    LIPSYNC.mkdir(parents=True, exist_ok=True)
    manifest = {"generatedAt": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
                "fps": FPS, "width": 1536, "height": 864, "lines": records}
    (LIPSYNC / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")

    OUT.mkdir(exist_ok=True)
    with open(OUT / "lipsync_coverage.csv", "w", newline="", encoding="utf-8-sig") as f:
        wr = csv.writer(f)
        wr.writerow(["id", "speaker", "character", "image", "start", "end", "status", "method", "device", "file",
                     "frames", "expectedFrames", "quality", "approved", "fallback", "notes"])
        for r in rows:
            wr.writerow([nnn(r["id"]), r["speaker"], r["character"], r["image"], tc(r["inMs"]), tc(r["outMs"]),
                         r["status"], r["method"] or "", r["device"] or "", r["file"] or "", r["frames"] or "",
                         r["expectedFrames"], r["quality"] or "", "yes" if r["approved"] else "no",
                         r["fallback"] or "", r["notes"]])

    n = len(rows)
    by_status = Counter(r["status"] for r in rows)
    by_method = Counter(r["method"] or "none" for r in rows if r["status"] == "ok")
    approved = [r for r in rows if r["approved"]]
    sec = lambda rs: sum(r["outMs"] - r["inMs"] for r in rs) / 1000  # noqa: E731
    md = ["# Lip-sync coverage report", "",
          f"Generated {manifest['generatedAt']} from the clips on disk.", "",
          f"- Dialogue lines: **{n}** ({sec(rows):.1f} s)",
          f"- Clips generated and valid: **{by_status.get('ok', 0)}**, failed: **{by_status.get('failed', 0)}**, "
          f"not generated yet: **{by_status.get('missing', 0)}**",
          f"- Approved for the edit: **{len(approved)}** lines ({sec(approved):.1f} s, "
          f"{100 * sec(approved) / sec(rows):.1f}% of dialogue time)",
          "- By method: " + ", ".join(f"{k}: {v}" for k, v in sorted(by_method.items())),
          "", "Lines that are not approved are shown as the planned still image in the edit.", "",
          "| ID | Speaker | Image | Start | End | Status | Method | File | Quality | In edit | Fallback / notes |",
          "|---|---|---|---|---|---|---|---|---|---|---|"]
    for r in rows:
        note = " ".join(filter(None, [r["fallback"] or "", r["notes"]])).replace("|", "/")
        md.append(f"| {nnn(r['id'])} | {r['speaker']} | {r['image'].split('/')[1]} | {tc(r['inMs'])} | {tc(r['outMs'])} | "
                  f"{r['status']} | {r['method'] or '—'} | {r['file'] or '—'} | {r['quality'] or '—'} | "
                  f"{'yes' if r['approved'] else 'no'} | {note} |")
    (OUT / "lipsync_coverage.md").write_text("\n".join(md) + "\n", encoding="utf-8")
    print(f"coverage: {by_status.get('ok', 0)}/{n} clips valid, {len(approved)} approved, "
          f"{by_status.get('failed', 0)} failed, {by_status.get('missing', 0)} missing -> "
          f"{(OUT / 'lipsync_coverage.md').relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
