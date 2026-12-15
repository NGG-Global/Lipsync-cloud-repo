# Lip-sync contract (generators ↔ Remotion edit)

Everything here is relative to the repository root. `timeline.json` is the source of truth.

## Inputs (made by `npm run prepare`)

| Path | Content |
|---|---|
| `public/audio/master.wav` | Lossless decode of the master, 44.1 kHz mono, exactly 877.960 s. Remotion plays this once. |
| `public/dialogue/NNN.wav` | 16 kHz mono PCM, exactly `inMs..outMs` of line NNN (001–202). |

## Clips (made by `npm run lipsync`)

`public/lipsync/NNN.mp4`, one per dialogue line:

- H.264, yuv420p, BT.709, **no audio track**, 25 fps, 1 s GOP.
- Same pixel size as the source image (1536×864). The clip is the *whole original image* with only
  the mouth/jaw region changed, so it can replace the still 1:1 under any camera transform.
- Frame count = `ceil((outMs − inMs) / 40)`. Frame `k` shows line time `inMs + k·40 ms`.
  At composition frame `f` the matching clip frame is `round(f − inMs/40)`.
- The first and last 2 frames ease from/to the untouched still, so switching between still and clip does not pop.

## Status records

`public/lipsync/status/NNN.json`, written by whichever generator produced the clip:

```json
{ "id": 6, "speaker": "…", "character": "scp", "image": "01_SCP_Instructor/SCP-08_Interview.jpg",
  "inMs": 23140, "outMs": 39070, "expectedFrames": 399,
  "status": "ok", "method": "musetalk-v1.5", "device": "cpu-bf16",
  "file": "lipsync/006.mp4", "frames": 399,
  "quality": "pass", "approved": true, "fallback": null, "notes": "", "metrics": {}, "generatedAt": "…" }
```

- `status`: `ok` | `failed`.
- `method`: `musetalk-v1.5` | `jaw-rig` | `static` (no animation: the edit shows the still).
- `quality`: `pass` | `review` | `fail`. `approved` is what the edit obeys.
- `fallback`: `null`, or a short description when the default method for that character was not used.

`public/lipsync/manifest.json` is the merge of all status records
(`python tools/production/coverage_report.py`), shaped `{ "lines": { "006": { …record… } } }`.

## Rules for the edit

1. Use clip NNN only if its manifest record has `status == "ok"` and `approved == true` and the file exists.
   Otherwise show the planned still (and never fail the render because a clip is missing).
2. Use it only while line NNN is spoken **and** the shot shows that line's `image`
   (in the split-screen shot, each side is checked separately: 146 = Fazbear, 147 = Jack).
3. Clip time is always relative to the line's `inMs`, including after a reaction cutaway: never restart it.
4. Clips are muted. The only audio in the film is the master.
5. Silent characters (Slender Man, Jason, Art, Huggy Wuggy, Tails Doll) never get a clip.
