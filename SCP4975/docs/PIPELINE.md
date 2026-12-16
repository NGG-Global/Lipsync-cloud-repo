# Render runbook

## Two-file edition

On a clean extraction, run python bootstrap.py /absolute/path/to/SCP-4975.mp3 --preview inside the extracted folder. If the audio has its original filename and is next to the folder, python bootstrap.py --preview is enough. This needs Python 3.10+, NumPy, ffmpeg and ffprobe. It imports the unchanged narration, rebuilds 43 drive files and the AAC mix, renders the static review and checks the package. Omit --preview to skip the optional review render. No GPU is needed for this preparation. Proceed below after successful preparation. Do not rerun initialization after making creative changes.

## Runtime

Start inside the extracted SCP4975 directory. Use a Linux path with plain ASCII letters, digits, slashes, underscores or hyphens. Some upstream commands interpolate unquoted paths. Use Python 3.10+, ffmpeg and ffprobe with libx264, AAC, FLAC and alimiter. NumPy is used only by sound.py. The original SFX stems are included. Keep the full ZIP out of the tracked repository unless the owner requests it.

For inference, use an existing trusted [MuseTalk checkout](https://github.com/TMElyralab/MuseTalk), configured per its own installation guide with CUDA, compatible PyTorch, v1.5 UNet, SD VAE, Whisper, face parsing and pose checkpoints. Use the checkout’s Python environment for the adapter. The weights and the repository are external dependencies. Inspect local flags against scripts/inference.py and inference.sh before spending GPU time. A fork may need a small adjustment to tools/muse.py. No API key, voice cloning, paid generation or publishing is part of this workflow.

## Run sequence

Set MUSE to the absolute path containing scripts/inference.py. Work from the package root.

```bash
export MUSE=/workspace/MuseTalk
python tools/check.py --source
python tools/muse.py --repo "$MUSE" --pilot --config-only
python tools/muse.py --repo "$MUSE" --pilot --batch 4
```

The config-only step writes a JSON-compatible YAML object in work/tasks.yaml. The pilot uses CR1_01, CB1_01, CN0_01 and GR3_01. Inspect the resulting renders/v15 MP4 files with their guide audio. Verify Roni’s opening, Bootz’s dry reply, Noam’s hesitant first line and the last whisper. Require the correct identity, stable jawline, articulation without teeth flicker and no audible drift. Fix issues before the full pass. Use --batch 1 for memory pressure. Use --fp16 only if supported by the GPU and model. Do not assume a successful return code means every file was written.

```bash
python tools/muse.py --repo "$MUSE" --batch 4
python tools/finish.py --width 1920 --workers 2
python tools/check.py --final
cp subtitles/he.srt output/he.srt
ffmpeg -v error -i output/SCP-4975.mp4 -f null -
```

The adapter skips completed results after a rate, size and frame-count check. A few frames of missing tail are tolerated only inside the unused handle. Quarantine stale or invalid results before a rerun so upstream encoding cannot stall on an overwrite question. Renders should be H.264 at 1344×756, 25 fps. If a local model changes resolution, use a matched full-frame output rather than a face crop. If CUDA is unavailable, complete the checks, export the config and run the commands above when a GPU is available. A different GPU host must recreate the absolute paths using the adapter.

## What goes where

- All intervals are half-open. Program time starts at frame 0. turns.csv uses integer centiseconds of actual speech in the mastered dialogue. shots.csv uses integer program frames. A turn can cross shots. The turns column includes even tiny overlaps. Only drive_turns may animate the visible face.
- jobs.csv links each input portrait to its corresponding 16 kHz mono WAV reel and desired output. segments.csv maps each sync shot to **reel-local** frames. Example S001 uses frames 8 through 105 inclusive from CR1_01, yielding program frames 0 through 97 inclusive. There are eight frames of silent padding at both ends of each segment. These handles never enter the master cut.
- drive WAVs contain only the on-camera actor. They are grouped by portrait, not playback order. tools/prepare.py extracts at most 50 ms of adjacent breathing room per edge and caps batches at 27 seconds. Its output is built by bootstrap.py. Running it rewrites drive WAVs, jobs.csv and segments.csv. Regenerate only after a timing or source change. Back up and invalidate affected render files first.
- finish.py trims by frame and takes picture only. During listening holds it restores the still to suppress idle speech. If changes in texture at those boundaries are noticeable, match colour and feather the mouth patch locally, leaving the rest of the shot untouched. The original review cut uses stills throughout. The first creature image is at frame 14686 and the last shot is black.
- The default assembly copies the supplied mastered AAC track once. The reference mix is mono at 48 kHz. Additional layers would duplicate effects. Use the separate SRT sidecar. Split lines are aligned with recognition timestamps and should be proofread on playback, especially one-word exchanges.
- Optional replacements for atmospheric inserts must match the existing frame count and aspect. For X10 the same still recurs deliberately. Keep the closing hold motionless. If adding separate moving footage, adapt the insert branch in finish.py and rerun the conform check.

## Sound changes

```bash
KNOCKS_DB=-3 FOLEY_DB=-2 BED_DB=0 python tools/sound.py --mix-only
python tools/finish.py --wav
python tools/check.py --final
```

The example lowers the clicks and foley. Zero is the shipped trim for each bus. The script rebuilds work/mix.wav and replaces audio/mix.m4a in the working copy. Keep a backup if comparing versions. Running sound.py without --mix-only regenerates all procedural stems and the cue list. Change sound.py to move cues, since sfx.csv documents the exported schedule. The mix uses +3 dB before limiting, preserves time zero and pads the last 30 ms with silence. No gating or global silence removal. To refresh only the reference edit run python tools/preview.py.

## Acceptance

Use python tools/finish.py --test-stills --width 768 followed by python tools/check.py --test to exercise the complete edit without inference. These commands create a labelled test under work/test. The test uses temporary still reels, so it cannot validate mouth performance.

Before delivery inspect S003, S008, S035, S095, S145, S152, S172, S221, S222 and S226 with sound. In S226 keep the mouth still during Noam’s question. Confirm there are no extra titles, logos, missing frames, repeat audio, visible scene changes during the locked neck hold, or clipped final consonants. Take a spot reading of sync at the beginning, middle and end with a target error of one frame or less. The technical check is separate from visual and listening review. Note the model version, actual hardware, automated results, manual checks, any rejected takes and unresolved defects in output/QA_HE.md.
