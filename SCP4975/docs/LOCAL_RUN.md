# Running the package in this repository (no GPU)

`docs/PIPELINE.md` describes the run on a CUDA machine with the upstream MuseTalk command line. This page records how
the same package is run with the MuseTalk v1.5 engine that is already installed in this repository, on a CPU.
Timeline, drive audio, mix, subtitles and file names are those of the package; nothing in `timeline/` was edited.

## Commands

Run from `SCP4975/`, with the repository's environment (`../.venv`, created by `../setup.sh`).

```bash
../.venv/bin/python bootstrap.py /path/to/SCP-4975.mp3 --preview   # once, on a fresh extraction
../.venv/bin/python tools/muse_local.py --survey                   # face boxes and masks -> work/survey/sheet.jpg
../.venv/bin/python tools/muse_local.py --pilot                    # CR1_01, CB1_01, CN0_01, GR3_01
../.venv/bin/python tools/review.py sheet S001 S004 S008 S226      # review sheets -> work/review/
GLIBC_TUNABLES=glibc.malloc.hugetlb=1 ../.venv/bin/python tools/muse_local.py --max-minutes 100   # all remaining reels; run again to continue
../.venv/bin/python tools/review.py holds                          # listening holds are still the still
../.venv/bin/python tools/review.py sync                           # measurements per reel
../.venv/bin/python tools/finish.py --width 1280 --workers 4 --local-reels   # about 90 s on four cores
../.venv/bin/python tools/check.py --final --width 1280
../.venv/bin/python tools/verify_film.py                           # frame-exact conform, audio position, black ending
cp subtitles/he.srt output/he.srt
ffmpeg -v error -i output/SCP-4975.mp4 -f null -
```

For 1080p use `--width 1920` in both commands (the stills are 1344x756, so this enlarges them).

## Speed on a CPU

Start the reel run with `GLIBC_TUNABLES=glibc.malloc.hugetlb=1`. Without it the process spent about 0.87 of the
four cores in the kernel, serving roughly 600,000 page faults per second for short-lived frame and tensor buffers.
With the setting glibc asks for 2 MB pages (the kernel's transparent huge pages are in `madvise` mode here) and the
same measurement shows about 15,000 faults per second and 0.37 core of system time.

Measured on this run (4 cores, no GPU): 0.56–0.58 s per generated frame before, 0.45 s on the first full reel after.
The setting changes memory handling only; a benchmark of the same operations returned identical values with and
without it. Two instances cannot run side by side: one instance holds about 7 GB of the 15 GB.

## What was added or changed

| File | Change | Reason |
|---|---|---|
| `tools/muse_local.py` | new | Renders `renders/v15/<reel>.mp4` with the repository engine (`../tools/production/lipsync_batch.py`). Same inputs and outputs as `tools/muse.py`. |
| `tools/review.py` | new | Review sheets, the listening-hold check and the per-reel measurements. |
| `tools/verify_film.py` | new | Checks on the finished film: every sync shot against its reel at offsets of -2..+2 frames, the sound track against the driving audio, the black ending and the first creature frame. |
| `docs/QA_RUN_HE.md` | new | Copy of the QA report delivered as `output/QA_HE.md` (the `output` folder is not tracked). `docs/QA_HE.md` is the package's own pre-delivery note and is unchanged. |
| `config/faces.json` | new | Face settings for `muse_local.py`. |
| `tools/finish.py` | `--width 1280`, `--local-reels` | 720p delivery; one colour pipeline for the local reels (see below). Without `--local-reels` the script behaves as shipped. |
| `tools/check.py` | `--width N` after `--final` | The shipped check expects 1920. |

`tools/finish.py` and `tools/check.py` therefore no longer match `SHA256SUMS`. `tools/check.py --source` was run on
the untouched extraction before these edits and passed.

## How the local reels differ from upstream reels

- **Only the mouth and jaw region changes.** Every other pixel of a rendered frame is the supplied still. Skin
  texture of the still is put back over the generated region where the face did not move (`detail_lo` 18,
  `detail_range` 40 in `config/faces.json`). With the engine's default texture setting the lower face was visibly
  softer than the still, most of all on Bootz's stubble; that first pilot take was rejected and is kept in
  `work/rejected/pilot_default_texture/`.
- **The model runs only on the speaker's own turns.** Frames outside them (listening holds, the eight-frame handles)
  are written as the untouched still. `finish.py` shows the still on those frames in any case. `--full` runs the model
  on every frame.
- **Eased edges.** The generated mouth is blended in over the guard frame before a turn and out over the two guard
  frames after it.
- **Colour.** The local reels are BT.709, limited range, written with an exact conversion. The package's stills are
  full-range BT.601 JPEGs. With `--local-reels`, `finish.py` cuts sync shots from the reel alone and converts the
  stills of the other shots to BT.709 with `zscale`; measured difference between the two paths on the same picture:
  0.0 levels in luma, below 0.1 in chroma. The output is tagged BT.709.

## Limits

- Hebrew is not among the languages named in MuseTalk's documentation. Results were judged on frame sheets and on
  measurements, not against a Hebrew benchmark.
- The measurements (`motion`, `syncCorr`, the offset of mouth motion against loudness) describe open-and-close rhythm.
  They do not establish that the right phoneme is shown.
- No listening review can be done in this environment. A person should watch the film with sound before release.
