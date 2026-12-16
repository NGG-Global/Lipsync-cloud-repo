# Lip-sync character tests (Phase 4)

Date of tests: 15 December 2026. Machine: 4-core CPU, 15 GB RAM, no GPU. All figures are read from
`out/lipsync_tests/musetalk/results.json` and the status records in `public/lipsync/status/`.

Each of the ten speaking characters was tested on one representative line before the full batch was started.
Verdicts combine three automatic measures with a visual review of contact sheets (closed / mid / open frames,
enlarged mouth crops, and the difference against the untouched still).

| Measure | Meaning | Automatic gate |
|---|---|---|
| `motion` | Mean frame-to-frame change inside the composited mouth region (8-bit levels). | `fail` below 0.05 (mouth does not move); `fail` below 0.12 only when `syncCorr` is also below 0.20 |
| `syncCorr` | Correlation, per frame, between how far the mouth region departs from the still and the line's loudness envelope. A rough indicator only: it rewards open-and-close rhythm, not correct phonemes. | `review` below 0.10 on lines longer than one second |
| `deviation` | Mean absolute difference from the still inside the mouth region. Reported for comparison between settings; no gate. | none |
| `landmarkScore` | Confidence of the face-landmark model for the face that was animated. | `review` below 0.45 |

These gates are the project's own working values, set by inspection during the tests. They are not an industry standard.

The table shows gate version 2 (`musetalk_gate` in `tools/production/common.py`). Version 1 failed every clip with
`motion` below 0.12. During the full batch, lines 007 and 008 fell just under that value (0.105 and 0.114) although
the mouth visibly follows the voice on the contact sheets, so low motion now fails only when it is also unrelated to
the voice. `tools/production/coverage_report.py` re-derives every MuseTalk verdict from the stored measurements, so
the change needed no regeneration, and a clip written under the old rule is corrected the next time the report runs.

## 1. MuseTalk v1.5 characters

First pass used MuseTalk's default face-parsing mask. Second pass ("v2") used the per-character settings now stored in
`config/lipsync_faces.json`: a mouth-only mask, colour matching to the surrounding ring, restoration of the still's
fine texture, and for Bigfoot a chroma lock.

| Character | Test line / image | Pass 1 (default mask) | Pass 2 (tuned) | Verdict |
|---|---|---|---|---|
| SCP instructor | 005 / SCP-01B_Coffee | sync 0.72, deviation 0.95. Natural. | sync 0.77, deviation 0.79 | **Approved.** Best result of the set. |
| John Kramer | 038 / JIG-02_Speech | sync 0.28, deviation 0.98. Natural. | sync 0.28, deviation 0.76 | **Approved.** |
| Freddy Krueger | 011 / KRU-02_Leaning | sync 0.30, deviation 1.67. Burn texture smoothed around the mouth. | sync 0.29, deviation 1.21. Texture kept. | **Approved** with tuned mask. |
| Pennywise | 004 / PEN-03_SideEye | sync 0.27, deviation 1.71. Painted smile replaced by generic lips. | sync 0.13, deviation 1.08. Make-up lines kept. | **Approved** with tuned mask. Motion is deliberately small; the lowest sync figure of the set. |
| Jeff the Killer | 022 / JEF-02_Outburst | sync 0.39, deviation 1.31. Cheek scars softened. | sync 0.37, deviation 0.90. Scars kept. | **Approved** with tuned mask. |
| Bigfoot | 089 / BIG-02_Closeup | sync 0.40, deviation 1.82. Pink, human-looking lips. | sync 0.45, deviation 1.22. Fur colour kept. | **Approved** with tuned mask and chroma lock. A faint dark tint near the chin appears in a few frames. |
| Laughing Jack | 080 / JACK-02_Hand_Raised | sync 0.21, deviation 2.91. **Rejected**: the painted grin and teeth were destroyed. | not repeated | **Moved to the jaw rig** (section 2). |

Generation speed in the tests was 0.69–1.05 s per frame on CPU (bf16).

### Close-up images

MuseTalk generates the face at 256 × 256 px. On three images the face is about 1.5–1.6 times larger than that
(Bigfoot `BIG-02_Closeup`, Krueger `KRU-03_Smirk`, instructor `SCP-04_Deadpan`), and the first production clips
showed a mouth area visibly softer than the sharp skin, fur or burn texture around it. This was found when the clips
were reviewed inside the edit at full resolution, not in the Phase 4 tests, which used smaller faces for Krueger and
the instructor.

| Image | Change (`config/lipsync_faces.json` → `images`) | Result after regeneration |
|---|---|---|
| `BIG-02_Closeup` | Narrower mouth mask (`wx` 0.65), texture restoration tolerance 18 / 40 | Beard kept around the lips; the dark patch that appeared on the cheek fur is gone. |
| `KRU-03_Smirk` | Texture restoration tolerance 22 / 45 | Burn texture kept on the chin and lips. Scar lines of the still remain fixed over the moving lips, which is visible on close inspection. |
| `SCP-04_Deadpan` | Texture restoration tolerance 18 / 40 | Stubble and skin detail kept around the mouth. |

Four clips already generated for these images (088, 089, 149, 166) were regenerated; no other clip was affected.
The remaining softness of the lips themselves on these close-ups is a limit of the 256 px generator.

## 2. Jaw-rig characters

Freddy Fazbear, Squidward and Nessie have no human face for MuseTalk to work on, and Laughing Jack failed the
MuseTalk test. All four are animated by `tools/production/jaw_rig.py`, which moves the character's own mouth pixels
(rigid mechanical jaw, local elastic mouth, or hinged lower jaw) from the line's audio. The full report, per image,
is in `docs/reports/jaw_rig_report.md`.

| Character | Technique | Images | Verdict |
|---|---|---|---|
| Freddy Fazbear | Rigid mechanical jaw, five servo positions | FAZ-01, FAZ-02, FAZ-03 | **Approved.** FAZ-02 is a wide shot; movement is modest (10 px). |
| Squidward | Local elastic mouth warp, nose protected | SQUID-01 to SQUID-04 | **Approved.** |
| Nessie | Hinged lower jaw | NES-01 to NES-04 | **Approved.** NES-03 is the weakest: the front of the opened mouth is a smooth band when enlarged. |
| Laughing Jack | Elastic jaw warp under the painted grin | JACK-01 to JACK-03 | **Approved.** Opening is small (5–8 px) so that the grin is not distorted. |

The jaw rig follows rhythm and loudness, not phonemes. It is honest mouth movement in time with the voice, not
phoneme-accurate lip-sync, and is reported as `jaw-rig` (not `musetalk`) in the coverage report.

## 3. Documented fallbacks and known limits

- **Laughing Jack**: default method changed from MuseTalk to the jaw rig after the failed test above.
- **Lines 146 and 147** (Fazbear and Jack speaking the same sentence 55 ms apart): the two recordings overlap in the
  master, so each character is driven by the mixed audio. Both are marked `quality: review` and remain approved because
  the two voices say the same words almost in unison.
- **Hebrew**: MuseTalk's own documentation names Chinese, English and Japanese as examples of supported audio languages
  (`MuseTalk/README.md`). Hebrew is not named. Results here were judged by eye and by the measures above; they were not
  checked against a Hebrew-specific benchmark.
- **Playback with sound**: sync was assessed from frame sheets, envelope plots and correlation figures. A listening
  review of the final film by a person is still advisable.
- **Silent characters** (Slender Man, Jason, Art, Huggy Wuggy, Tails Doll) receive no mouth animation.

## 4. Full batch result (16 December 2026)

Figures are read from the status records in `public/lipsync/status/` and from `public/lipsync/manifest.json` after the
last run of `tools/production/coverage_report.py`. All 202 dialogue lines have a clip; none fell back to the still.

| Method | Character | Lines | Frames | Median `syncCorr` | Lowest `syncCorr` |
|---|---|---:|---:|---:|---:|
| MuseTalk v1.5 | SCP instructor | 69 | 7,828 | 0.46 | 0.15 |
| MuseTalk v1.5 | Pennywise | 22 | 1,747 | 0.36 | −0.09 |
| MuseTalk v1.5 | Freddy Krueger | 19 | 1,601 | 0.44 | 0.13 |
| MuseTalk v1.5 | Bigfoot | 16 | 1,793 | 0.33 | 0.08 |
| MuseTalk v1.5 | Jeff the Killer | 15 | 1,858 | 0.31 | 0.07 |
| MuseTalk v1.5 | John Kramer | 13 | 1,927 | 0.42 | 0.24 |
| Jaw rig | Nessie | 17 | 1,477 | not measured | not measured |
| Jaw rig | Freddy Fazbear | 13 | 936 | not measured | not measured |
| Jaw rig | Squidward | 12 | 1,209 | not measured | not measured |
| Jaw rig | Laughing Jack | 6 | 531 | not measured | not measured |

MuseTalk total: 154 lines, 16,754 frames (670 s of speech), generated on CPU with bf16 autocast. Jaw rig total: 48 lines,
4,153 frames. Gate verdicts: 151 MuseTalk lines `pass`, 3 `review`; 46 jaw-rig lines `pass`, 2 `review` (146 and 147,
see section 3).

### Lines marked `review`

Each was inspected on a twelve-frame contact sheet. In addition, the frame-to-frame motion of the lower face was
correlated with the line's loudness at offsets of −6 to +6 frames; lines 006 and 132 (both `pass`) serve as reference
and peak one to two frames before the sound, at 0.37 and 0.25.

| Line | Character / image | `syncCorr` | Offset check | Decision |
|---|---|---:|---|---|
| 046 | Pennywise / PEN-02_Outrage | −0.09 | No positive peak at any offset (highest 0.07). | Kept. The mouth articulates throughout a fast, continuous sentence and the make-up is intact, but the measures do not confirm that it follows the voice. Check this line by ear. |
| 106 | Bigfoot / BIG-01_Base | 0.08 | Peak 0.40 two frames before the sound, as in the reference lines. | Kept. |
| 119 | Jeff the Killer / JEF-02_Outburst | 0.07 | Peak 0.27 two frames after the sound; a second, lower peak three frames before. | Kept. Scars intact. Check by ear. |

The stills of lines 046 and 119 show an open mouth. `syncCorr` measures departure from the still, so on such images
a closing mouth counts as movement away from the still and the figure is biased downwards. The offset check does not
depend on the pose of the still, which is why it was added for these lines.

Two container restarts interrupted the batch. Generation resumed from the status records each time: completed clips
were kept, and only the line that was in progress at the moment of each restart was started again. Four clips (088,
089, 149, 166) were regenerated on purpose after the close-up tuning described in section 1.
