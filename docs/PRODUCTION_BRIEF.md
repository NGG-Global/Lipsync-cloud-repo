# Production brief — Laila Lavan 1000 Subscribers Special

Source: the producer's brief delivered with the production package. It supersedes the
section of `CLAUDE.md` that treats lip-sync as an optional future enhancement.
**Actual lip-sync generation is a core requirement of this project.**

Objective: a fully edited, dialogue-driven Hebrew horror-comedy mockumentary with synchronized
character speech, natural camera movement, comedic timing and professional post-production.
Not a slideshow.

## Phase 1 — Environment and repository audit
Determine: installed MuseTalk version, available weights, Python and PyTorch versions, CUDA
availability, GPU and VRAM, FFmpeg, Node.js and Remotion compatibility, project structure.
Preserve the existing MuseTalk installation. Prefer MuseTalk 1.5. If GPU inference is unavailable,
implement a complete portable GPU inference pipeline compatible with Kaggle Notebooks. Do not
silently skip lip-sync because of missing hardware.

## Phase 2 — Asset validation
Validate 50 character images, 202 dialogue lines, 213 editing shots, all 10 speaking characters,
the complete audio master, and all image paths referenced in `timeline.json`. `timeline.json` is
the authoritative source for timing, speaker identity, image selection and editorial sequencing.
Never change the original dialogue timing.

## Phase 3 — Automatic audio segmentation
Using FFmpeg and the exact `inMs` / `outMs` fields, extract one audio segment per dialogue line to
`public/dialogue/001.wav` … `202.wav` (lossless PCM, mono, 16 kHz). Preserve the original master
separately. No regenerated dialogue, no text-to-speech. Lines 146 and 147 overlap: prefer isolated
original recordings if available, otherwise flag them for special handling rather than driving two
different characters with mixed speech.

## Phase 4 — Character-specific lip-sync tests
Before the full run, generate short representative test clips for: SCP Instructor (standard human
face), John Kramer (elderly), Pennywise (theatrical makeup), Freddy Krueger (textured features),
Jeff the Killer (extended smile), Laughing Jack (exaggerated clown features), Bigfoot (non-human),
Squidward (stylized CGI), Freddy Fazbear (mechanical jaw), Nessie (reptilian). Use the supplied
images without redesigning them. Evaluate face detection, mouth alignment, identity preservation,
temporal stability and artifacts. Save test outputs and a quality assessment report.

## Phase 5 — MuseTalk lip-sync generation
For every eligible line: read speaker and image, load the extracted audio, prepare a 25 FPS source
from the image, detect the intended character's face, configure and optimise the face bounding box,
run MuseTalk, composite the generated facial region back into the original image, preserve the
original resolution and aspect ratio, validate duration and frame count, save a muted clip named
by line ID: `public/lipsync/001.mp4` … `202.mp4`.

Do not animate unrelated people in the background. Do not replace the entire face when only the
mouth region needs modification. Preserve costumes, makeup, scars, fur, proportions and identity.
Use separate configurable face bounding boxes per character image. Cache face detection and
preprocessing for repeated images. Load the model once per batch. Resumable processing, progress
reporting and error logging. Never regenerate completed clips unnecessarily.

## Phase 6 — Non-human characters
Implement fallbacks where standard facial inference fails.
- **Freddy Fazbear:** mechanically articulated lower jaw driven by speech amplitude and phonetic
  rhythm; keep the rigid upper muzzle and animatronic look.
- **Squidward:** localized mouth animation preserving the exaggerated anatomy and oversized nose.
- **Nessie:** localized lower-jaw animation with natural rotational movement; keep her reptilian look.
- **Bigfoot:** attempt MuseTalk first; preserve the fur around the mouth, no human-looking skin patches.
- **Pennywise and Jeff:** preserve the permanent smile and makeup; no generic human lips.

If high-quality lip-sync is impossible for a shot, use a professionally timed reaction cutaway or an
approved alternative. Never use visibly broken facial animation in the final render. Document every fallback.

## Phase 7 — Silent characters
Never lip-sync: Slender Man, Jason Voorhees, Art the Clown, Huggy Wuggy, Tails Doll. Their silence
is part of the comedy. Use subtle camera movement, reaction shots, uncomfortable pauses and framing.

## Phase 8 — Remotion video editing
React, TypeScript, Remotion. 1920x1080, 25 FPS, 21,949 frames. Original audio master used exactly
once. All lip-sync clips muted. Preserve all original audio timing. Use lip-sync clips whenever the
corresponding character is speaking and visible. During reaction shots the dialogue continues under
the cutaway. When returning to the speaker, resume the lip-sync clip at the correct source offset;
do not restart the speech animation.

## Phase 9 — Mockumentary cinematography
Workplace documentary comedy: subtle handheld imperfections, motivated documentary zooms, awkward
reaction close-ups, sudden comedic punch-ins, natural pauses, interview segments, character lower
thirds, occasional focus adjustments, restrained movement during emotional dialogue. Avoid
repetitive Ken Burns effects, excessive transitions, flashy animation, slideshow aesthetics. Use the
existing images creatively while keeping visual continuity. Follow the scene-specific instructions
in `CLAUDE.md`.

## Phase 10 — Graphics and comedic details (native Remotion components)
Opening title; interview lower thirds; subscriber milestone graphics; Poppy Playtime view
statistics; presentation slides; fake viewer comments; Art's handwritten note; Slender Man signal
interference; Bigfoot's intentional focus problems; Nessie's video-conferencing interface; Freddy
Fazbear's 72-slide presentation; recording indicators; closing credits; post-credits scene.
All visible Hebrew text must render correctly RTL. Do not display ElevenLabs performance tags.
Do not introduce additional dialogue or fictional statistics.

## Phase 11 — Quality assurance
Automatically validate: missing assets, missing dialogue clips, failed face detections, incorrectly
selected faces, audio/video sync, lip-sync clip durations, unexpected black frames, aspect ratios,
frame gaps or overlaps, Hebrew typography, broken image paths, character identity consistency.
Generate representative preview renders before the complete export, inspect them, fix visible
problems. Produce a lip-sync coverage report with, per line: ID, speaker, source image, start and
end time, generation status, inference method, output file, quality assessment, fallback method.

## Phase 12 — Final delivery
1. Complete editable Remotion project. 2. All dialogue audio segments. 3. All lip-sync clips.
4. Final rendered MP4. 5. Hebrew SRT subtitles. 6. Lip-sync coverage report. 7. QA report.
8. Reproducible installation and execution instructions. 9. A Kaggle-compatible notebook if GPU
inference cannot run locally.

Commands: `npm run prepare`, `npm run lipsync:test`, `npm run lipsync`, `npm run preview`,
`npm run render`, `npm run validate`. The whole workflow must be resumable. Free, open-source tools
wherever possible. Do not commit large model weights, generated videos or credentials. Do not stop
after planning or scaffolding. If hardware limits prevent completion, finish the portable inference
pipeline and all remaining independent work, then state exactly what must be executed externally.
Never claim lip-sync was generated if only static images or placeholder animations were created.
