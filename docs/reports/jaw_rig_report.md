# Jaw rig: test and production report

Audio-driven mouth animation for the four characters MuseTalk cannot handle: Freddy Fazbear, Squidward, Nessie and Laughing Jack.
Tool: `tools/production/jaw_rig.py`. Rig data: `config/jaw_rigs.json`. All figures below are read from the status records in `public/lipsync/status/`.

## 1. Result

- 48 lines generated, 0 failed: Freddy Fazbear 13, Squidward 12, Nessie 17, Laughing Jack 6. 4153 frames in total, 1536x864, 25 fps, no audio track.
- 46 lines are `quality=pass, approved=true`. Lines 146 and 147 are `quality=review, approved=true` (see section 6).
- No image had to be rejected. NES-03 is the weakest and carries a caveat in its notes (section 5).
- Every clip passed the automatic checks in section 4. Frame 0 of each encoded clip sits between -0.134 and +0.045 levels of the still on average (mean absolute error at most 0.89 levels, which is H.264 noise at CRF 15).
- Correlation between the jaw curve and the line's amplitude envelope: minimum 0.69, median 0.86.
- Full run: 385 s wall time in a single process, peak memory 445 MB (figures printed by the run of 15 December; they will vary with machine load).

| Image | Lines | Technique | Max. travel | Verdict |
|---|---|---|---|---|
| FAZ-01_Base | 8 | rigid jaw drop | 16 px | pass, approved |
| FAZ-02_Presentation | 2 | rigid jaw drop | 10 px | pass, approved |
| FAZ-03_Confused | 3 | rigid jaw drop | 26 px | pass, approved |
| SQUID-01_Base | 6 | elastic lip warp | 12 px | pass, approved |
| SQUID-02_Outrage | 2 | elastic lip warp | 13 px open / 5.9 px close | pass, approved |
| SQUID-03_Phone | 2 | elastic lip warp | 11 px | pass, approved |
| SQUID-04_Interview | 2 | elastic lip warp | 9 px | pass, approved |
| NES-01_Base | 7 | hinged jaw | 25 px | pass, approved |
| NES-02_Closeup | 5 | hinged jaw | 30 px | pass, approved |
| NES-03_Boat | 2 | hinged jaw | 20 px | pass, approved |
| NES-04_Dusk | 3 | hinged jaw | 25 px | pass, approved |
| JACK-01_Base | 2 | elastic jaw warp | 8 px | pass, approved |
| JACK-02_Hand_Raised | 3 | elastic jaw warp | 8 px | pass, approved |
| JACK-03_Laughing | 1 | elastic jaw warp | 5 px open / 2.5 px close | pass, approved |

## 2. How it works

A frame is built in layers, and only inside the rig's region:

1. the untouched still;
2. a shaded mouth interior, shown only in the area the lip line has swept (dark at the top, a faint lift near the lower lip, fixed grain);
3. the jaw layer: the still's own pixels inside the jaw outline, moved by a rotation about a hinge and/or a drop, multiplied by a weight map that is 0 at the pins (hinge, mouth corners, a pinned upper lip) and 1 in the rigid core. One pin set gives a rigid jaw (Freddy), a hinge (Nessie) or an elastic warp (Squidward, Jack);
4. a protect matte that puts back things in front of the jaw (Squidward's nose).

Opening 0 returns the still itself, byte for byte. Outside the rig's region the frame is copied from the still and this is asserted for every frame.

The drive curve is computed per line from `public/dialogue/NNN.wav` at 100 Hz and sampled at 25 fps: amplitude envelope relative to the line's own loud level, more opening for open vowels (energy around the first formant) than for sibilants (high-frequency share), a pulse on each syllable onset (spectral flux), a gate that closes the jaw fully in pauses, attack and release smoothing, and per-line normalisation so quiet lines still articulate. Freddy's curve is quantised to five servo positions with hysteresis; Nessie's is smoothed for a heavier jaw; the two open-mouth poses (SQUID-02, JACK-03) may close below their rest pose between syllables. The first and last frame are the still and the second and second-to-last frame are at half amplitude. The curve is deterministic.

## 3. What was verified by looking at frames

- The contact sheet of each of the 14 images in its final state: closed, half-open and fully open frames decoded from the encoded test clip, enlarged mouth crops, the changed-pixel mask and the amplified difference against the still.
- Enlarged renders of all 14 rigs in their final state, taken straight from the renderer (before encoding) at half and full opening, and at the most closed and most open position for SQUID-02 and JACK-03. Zoom: Freddy 2.1x to 5.2x, Squidward 3x to 4x, Nessie 3x to 3.5x, Jack 8x to 9.6x. No seam, halo, stair-stepping or torn texture was seen; the weaknesses that remain visible at this size are the ones named in section 5 (Nessie's cavity ends in a straight edge at the snout, NES-03's front cavity is a smooth band, Jack's opening is small).
- Enlarged renders during tuning, for the rig being corrected each time (the zoom factors are given per image in section 5). These were not repeated for every rig after every change; the final pass above covers all of them.
- Twelve consecutive frames from eight of the final clips in `public/lipsync/` (lines 72, 84, 105, 109, 117, 146, 147, 158), to see the motion frame to frame.
- Jaw curve plotted against the amplitude envelope for the test line of every image; the plots for lines 141, 171, 188, 84, 74 and 177 were inspected.
- Defects found this way and corrected: a thin light line along Freddy's lowered teeth (the still showing through under the edge of the jaw layer); stair-stepped lip edges on Squidward; a static sliver of teeth at the edge of Squidward's nose in SQUID-02; Nessie's seam traced too low in NES-02; a cavity lighter than the existing seam on Nessie; a flat black slab at the front of NES-03; a drive curve that stayed open between syllables.

Not verified: playback in real time with sound. Synchronisation was judged from the plots and the correlation figures, not by watching and listening. A spot check of two or three clips per character in the edit is recommended.

## 4. Automatic checks on every clip

- No pixel outside the rig's region differs from the still (compared in memory before encoding): maximum difference 0 for all 48 clips.
- The closed pose is identical to the still.
- Frame count equals `line_frames(line)`, size 1536x864, 25 fps (ffprobe, frames counted): all 48 match.
- Frame 0 of the encoded clip, decoded with the exact BT.709 limited-range inverse of the writer, must be within 0.75 levels of the still on average. This guards against the colour offset that the earlier clip writer produced.
- A failure writes a `failed` status record with the reason and the batch continues. None occurred.

## 5. Per image

### FAZ-01_Base  (Freddy Fazbear)

**Technique.** Rigid lower jaw. The jaw layer (lower teeth row, lip and chin fur, taken from the still) is translated straight down; the two jaw joints at the mouth corners are pinned, so the fur stretches at the joints instead of tearing. The cavity revealed behind the teeth takes its colour from the existing dark seam.

**Parameters.** Motion: drop [0, 16] px. Pins: 1 point(s), falloff 40 px; 1 point(s), falloff 40 px. Lip line 14 points, jaw outline 16 points. Interior: top `auto`, floor `#1a1210`, floor strength 0.0, ambient 0.5. Drive: attack 15 ms, release 35 ms, 5 servo steps. Region that may change: x 656-886, y 378-501 (23143 px, 1.74 % of the frame).

**Lines.** 9, 12, 50, 56, 141, 146, 160, 186 (625 frames; envelope correlation 0.85 to 0.91). Test line: 141.

**Checked.** Closed, half and open frames decoded from the encoded clip; renders enlarged 2.9x and 3.5x; consecutive frames 8-19 of the final clip of line 146. Looked for: seam along the lowered lip, the two joints, overlap of the open jaw with the bow tie, anything moving on the table.

**Assessment.** Convincing mechanical jaw. The open jaw covers the top edge of the bow tie, which reads correctly. Motion is stepped by design (five servo positions). The paperwork on the table is far outside the changed region. Status: `pass`, approved.

**Files.** `out/lipsync_tests/jaw_rig/sheets/FAZ-01_Base_sheet.png` (contact sheet); `out/lipsync_tests/jaw_rig/sheets/FAZ-01_Base_poses.png` (fixed openings); `out/lipsync_tests/jaw_rig/sheets/FAZ-01_Base_curve_L141.png` (curve against envelope); `out/lipsync_tests/jaw_rig/rig/FAZ-01_Base_rig.png` (rig drawn on the still); `out/lipsync_tests/jaw_rig/FAZ-01_Base_L141.mp4` (test clip); `out/lipsync_tests/jaw_rig/sheets/filmstrip_L146.png` (consecutive frames of the final clip).

### FAZ-02_Presentation  (Freddy Fazbear)

**Technique.** Same rig as FAZ-01, scaled to the smaller face.

**Parameters.** Motion: drop [0, 10] px. Pins: 1 point(s), falloff 26 px; 1 point(s), falloff 26 px. Lip line 11 points, jaw outline 14 points. Interior: top `auto`, floor `#1a1210`, floor strength 0.0, ambient 0.5. Drive: attack 15 ms, release 35 ms, 5 servo steps. Region that may change: x 928-1072, y 295-380 (10082 px, 0.76 % of the frame).

**Lines.** 115, 117 (111 frames; envelope correlation 0.88 to 0.89). Test line: 117.

**Checked.** Contact sheet; render enlarged 5x; consecutive frames 6-17 of the final clip of line 117.

**Assessment.** Clean. The face is small in this wide shot (the jaw is about 130 px wide), so the 10 px travel is a modest movement and one servo step is only 2 px. It reads as speech but is the least expressive of the three Freddy images. Status: `pass`, approved.

**Files.** `out/lipsync_tests/jaw_rig/sheets/FAZ-02_Presentation_sheet.png` (contact sheet); `out/lipsync_tests/jaw_rig/sheets/FAZ-02_Presentation_poses.png` (fixed openings); `out/lipsync_tests/jaw_rig/sheets/FAZ-02_Presentation_curve_L117.png` (curve against envelope); `out/lipsync_tests/jaw_rig/rig/FAZ-02_Presentation_rig.png` (rig drawn on the still); `out/lipsync_tests/jaw_rig/FAZ-02_Presentation_L117.mp4` (test clip); `out/lipsync_tests/jaw_rig/sheets/filmstrip_L117.png` (consecutive frames of the final clip).

### FAZ-03_Confused  (Freddy Fazbear)

**Technique.** Same rig as FAZ-01; the drop follows the tilt of the head (3.5 px sideways for 26 px down).

**Parameters.** Motion: drop [3.5, 26] px. Pins: 1 point(s), falloff 70 px; 1 point(s), falloff 70 px. Lip line 23 points, jaw outline 18 points. Interior: top `auto`, floor `#1a1210`, floor strength 0.0, ambient 0.5. Drive: attack 15 ms, release 35 ms, 5 servo steps. Region that may change: x 599-1004, y 465-735 (77748 px, 5.86 % of the frame).

**Lines.** 16, 52, 163 (200 frames; envelope correlation 0.86 to 0.96). Test line: 163.

**Checked.** Contact sheet; render enlarged 2.2x.

**Assessment.** Convincing; the largest opening of the set. The fully open jaw covers part of the bow tie, as it would on the real costume. Status: `pass`, approved.

**Files.** `out/lipsync_tests/jaw_rig/sheets/FAZ-03_Confused_sheet.png` (contact sheet); `out/lipsync_tests/jaw_rig/sheets/FAZ-03_Confused_poses.png` (fixed openings); `out/lipsync_tests/jaw_rig/sheets/FAZ-03_Confused_curve_L163.png` (curve against envelope); `out/lipsync_tests/jaw_rig/rig/FAZ-03_Confused_rig.png` (rig drawn on the still); `out/lipsync_tests/jaw_rig/FAZ-03_Confused_L163.mp4` (test clip).

### SQUID-01_Base  (Squidward)

**Technique.** Elastic warp. The lower lip moves down by a weight that is 1 at the centre and falls to 0 at the two mouth corners; the nose is matted back on top, so the mouth opens on both sides of it. A dark maroon cavity is shown between the lips.

**Parameters.** Motion: drop [0, 12] px. Pins: 3 point(s), falloff 50 px; 3 point(s), falloff 50 px. Lip line 14 points, jaw outline 14 points, 1 protect polygon. Interior: top `#150a0c`, floor `#4a2630`, floor strength 0.9, ambient 0.3. Drive: attack 25 ms, release 55 ms. Region that may change: x 624-909, y 412-485 (16015 px, 1.21 % of the frame).

**Lines.** 58, 70, 72, 127, 144, 182 (621 frames; envelope correlation 0.83 to 0.92). Test line: 58.

**Checked.** Contact sheet; renders enlarged 3x at rest, half and full opening; consecutive frames 40-51 of the final clip of line 72.

**Assessment.** Clean opening on both sides of the nose, no step at the lobes, smooth lip edge. The light strip above the cavity is the shaded underside of the upper lip in the still, not a seam. Status: `pass`, approved.

**Files.** `out/lipsync_tests/jaw_rig/sheets/SQUID-01_Base_sheet.png` (contact sheet); `out/lipsync_tests/jaw_rig/sheets/SQUID-01_Base_poses.png` (fixed openings); `out/lipsync_tests/jaw_rig/sheets/SQUID-01_Base_curve_L058.png` (curve against envelope); `out/lipsync_tests/jaw_rig/rig/SQUID-01_Base_rig.png` (rig drawn on the still); `out/lipsync_tests/jaw_rig/SQUID-01_Base_L058.mp4` (test clip); `out/lipsync_tests/jaw_rig/sheets/filmstrip_L072.png` (consecutive frames of the final clip).

### SQUID-02_Outrage  (Squidward)

**Technique.** The mouth is already open. The upper boundary of the mouth is pinned; the lower lip opens further on loud syllables and closes slightly between syllables, and the existing cavity and tongue stretch with it (no new interior is painted). The lip is tapered to rest where it passes under the base of the nose.

**Parameters.** Motion: drop [0, 13] px, may close by 0.45 of the travel. Pins: 11 point(s), falloff 28 px; 2 point(s), falloff 40 px; 2 point(s), falloff 20 px. Lip line 13 points, jaw outline 14 points, 1 protect polygon. Interior: top `#150a0c`, floor `#4a2630`, floor strength 0.9, ambient 0.3. Drive: attack 25 ms, release 55 ms, closes by 0.45 between syllables. Region that may change: x 759-948, y 382-493 (16124 px, 1.21 % of the frame).

**Lines.** 74, 158 (74 frames; envelope correlation 0.77 to 0.83). Test line: 74.

**Checked.** Contact sheet; renders enlarged 2.6x and 5x at the closed, rest and open positions; consecutive frames 4-15 of the final clip of line 158. Looked for: the junction with the nose, the mouth corner at the cheek, the people in the background.

**Assessment.** Clean. The tongue stretches vertically with the lip at the loudest syllables, which suits the cartoon style. The people behind Squidward are outside the changed region. Status: `pass`, approved.

**Files.** `out/lipsync_tests/jaw_rig/sheets/SQUID-02_Outrage_sheet.png` (contact sheet); `out/lipsync_tests/jaw_rig/sheets/SQUID-02_Outrage_poses.png` (fixed openings); `out/lipsync_tests/jaw_rig/sheets/SQUID-02_Outrage_curve_L074.png` (curve against envelope); `out/lipsync_tests/jaw_rig/rig/SQUID-02_Outrage_rig.png` (rig drawn on the still); `out/lipsync_tests/jaw_rig/SQUID-02_Outrage_L074.mp4` (test clip); `out/lipsync_tests/jaw_rig/sheets/filmstrip_L158.png` (consecutive frames of the final clip).

### SQUID-03_Phone  (Squidward)

**Technique.** Same elastic warp as SQUID-01, for the three-quarter view.

**Parameters.** Motion: drop [0, 11] px. Pins: 1 point(s), falloff 45 px; 1 point(s), falloff 55 px. Lip line 12 points, jaw outline 13 points, 1 protect polygon. Interior: top `#150a0c`, floor `#4a2630`, floor strength 0.9, ambient 0.3. Drive: attack 25 ms, release 55 ms. Region that may change: x 607-888, y 429-495 (13798 px, 1.04 % of the frame).

**Lines.** 76, 78 (201 frames; envelope correlation 0.85 to 0.93). Test line: 78.

**Checked.** Contact sheet; render enlarged 3x.

**Assessment.** Clean. Only a short part of the mouth is visible to the left of the nose, so most of the movement is on the right. Status: `pass`, approved.

**Files.** `out/lipsync_tests/jaw_rig/sheets/SQUID-03_Phone_sheet.png` (contact sheet); `out/lipsync_tests/jaw_rig/sheets/SQUID-03_Phone_poses.png` (fixed openings); `out/lipsync_tests/jaw_rig/sheets/SQUID-03_Phone_curve_L078.png` (curve against envelope); `out/lipsync_tests/jaw_rig/rig/SQUID-03_Phone_rig.png` (rig drawn on the still); `out/lipsync_tests/jaw_rig/SQUID-03_Phone_L078.mp4` (test clip).

### SQUID-04_Interview  (Squidward)

**Technique.** Same elastic warp as SQUID-01; the nose hides the middle of the mouth, with a small visible piece on its far side.

**Parameters.** Motion: drop [0, 9] px. Pins: 1 point(s), falloff 50 px; 1 point(s), falloff 25 px. Lip line 11 points, jaw outline 11 points, 1 protect polygon. Interior: top `#150a0c`, floor `#4a2630`, floor strength 0.9, ambient 0.3. Drive: attack 25 ms, release 55 ms. Region that may change: x 635-858, y 360-420 (9863 px, 0.74 % of the frame).

**Lines.** 79, 188 (313 frames; envelope correlation 0.88 to 0.90). Test line: 188.

**Checked.** Contact sheet; render enlarged 3.6x.

**Assessment.** Clean. Small face in a wide shot; the 9 px opening is visible but restrained. Status: `pass`, approved.

**Files.** `out/lipsync_tests/jaw_rig/sheets/SQUID-04_Interview_sheet.png` (contact sheet); `out/lipsync_tests/jaw_rig/sheets/SQUID-04_Interview_poses.png` (fixed openings); `out/lipsync_tests/jaw_rig/sheets/SQUID-04_Interview_curve_L188.png` (curve against envelope); `out/lipsync_tests/jaw_rig/rig/SQUID-04_Interview_rig.png` (rig drawn on the still); `out/lipsync_tests/jaw_rig/SQUID-04_Interview_L188.mp4` (test clip).

### NES-01_Base  (Nessie)

**Technique.** Hinged jaw. The lower jaw (everything below the mouth seam, from the hinge to the snout) rotates about a pivot at the back of the jaw; a pin at the hinge blends the rotation to zero. The skin is the still's own pixels, resampled, so the scale texture is intact. The cavity continues the black of the existing seam with a faint warm lift near the lower lip.

**Parameters.** Motion: rotation 3.1 deg about pivot [682, 379]. Pins: 2 point(s), falloff 40 px. Lip line 30 points, jaw outline 25 points. Interior: top `#060403`, floor `#30191a`, floor strength 0.5, ambient 0.22. Drive: attack 40 ms, release 85 ms, smoothing 0.3. Region that may change: x 651-1104, y 379-688 (40847 px, 3.08 % of the frame).

**Lines.** 99, 103, 109, 169, 177, 190, 194 (603 frames; envelope correlation 0.69 to 0.94). Test line: 177.

**Checked.** Contact sheet; renders enlarged 1.5x and 3.4x at the snout; consecutive frames 20-31 of the final clip of line 109.

**Assessment.** Convincing: the mouth opens progressively from the hinge to the snout. At the snout the cavity ends at the silhouette in a straight edge; at normal size it reads as an open mouth, enlarged 3x it looks slightly cut out. Status: `pass`, approved.

**Files.** `out/lipsync_tests/jaw_rig/sheets/NES-01_Base_sheet.png` (contact sheet); `out/lipsync_tests/jaw_rig/sheets/NES-01_Base_poses.png` (fixed openings); `out/lipsync_tests/jaw_rig/sheets/NES-01_Base_curve_L177.png` (curve against envelope); `out/lipsync_tests/jaw_rig/rig/NES-01_Base_rig.png` (rig drawn on the still); `out/lipsync_tests/jaw_rig/NES-01_Base_L177.mp4` (test clip); `out/lipsync_tests/jaw_rig/sheets/filmstrip_L109.png` (consecutive frames of the final clip).

### NES-02_Closeup  (Nessie)

**Technique.** Same hinged jaw as NES-01. The front half of the seam was re-traced on the lower edge of the existing black gap after the first version left a lighter strip between the old seam and the new cavity.

**Parameters.** Motion: rotation 2.0 deg about pivot [488, 398]. Pins: 2 point(s), falloff 60 px. Lip line 53 points, jaw outline 26 points. Interior: top `#040303`, floor `#30191a`, floor strength 0.42, ambient 0.22. Drive: attack 40 ms, release 85 ms, smoothing 0.3. Region that may change: x 474-1304, y 395-864 (137169 px, 10.34 % of the frame).

**Lines.** 97, 101, 107, 111, 167 (361 frames; envelope correlation 0.73 to 0.85). Test line: 107.

**Checked.** Contact sheet; renders enlarged 2x at the hinge, 2.4x mid-jaw and 3x at the snout, before and after the re-trace.

**Assessment.** Convincing and the largest movement on screen (about 30 px at the snout). Two minor points: the water drips hanging from the jaw stay where they are while the jaw moves, and the water under the jaw does not react. Status: `pass`, approved.

**Files.** `out/lipsync_tests/jaw_rig/sheets/NES-02_Closeup_sheet.png` (contact sheet); `out/lipsync_tests/jaw_rig/sheets/NES-02_Closeup_poses.png` (fixed openings); `out/lipsync_tests/jaw_rig/sheets/NES-02_Closeup_curve_L107.png` (curve against envelope); `out/lipsync_tests/jaw_rig/rig/NES-02_Closeup_rig.png` (rig drawn on the still); `out/lipsync_tests/jaw_rig/NES-02_Closeup_L107.mp4` (test clip).

### NES-03_Boat  (Nessie)

**Technique.** Hinged jaw in profile. The mouth is already ajar with teeth showing: the lower teeth travel with the jaw, the upper teeth (including the large fang, which the lip line goes around) stay. A small sideways correction keeps the tip of the jaw moving straight down.

**Parameters.** Motion: rotation -2.7 deg about pivot [955, 395], drop [-6.5, 0] px. Pins: 2 point(s), falloff 50 px. Lip line 26 points, jaw outline 29 points. Interior: top `#0b0806`, floor `#3a2a1c`, floor strength 0.1, ambient 0.48. Drive: attack 40 ms, release 85 ms, smoothing 0.3. Region that may change: x 516-971, y 347-602 (41071 px, 3.09 % of the frame).

**Lines.** 105, 171 (239 frames; envelope correlation 0.78 to 0.81). Test line: 171.

**Checked.** Contact sheet; renders enlarged 1.75x (whole mouth) and 3.4x (front teeth) through three versions of the cavity; consecutive frames 30-41 of the final clip of line 105.

**Assessment.** Acceptable, and the weakest image of the set. Between the upper lip and the lower front teeth the cavity is a smooth dark-brown band with no detail of the far side of the mouth; at normal size it reads as an opening mouth, enlarged it is recognisable as synthetic. The boat is far outside the changed region. Status: `pass`, approved.

**Files.** `out/lipsync_tests/jaw_rig/sheets/NES-03_Boat_sheet.png` (contact sheet); `out/lipsync_tests/jaw_rig/sheets/NES-03_Boat_poses.png` (fixed openings); `out/lipsync_tests/jaw_rig/sheets/NES-03_Boat_curve_L171.png` (curve against envelope); `out/lipsync_tests/jaw_rig/rig/NES-03_Boat_rig.png` (rig drawn on the still); `out/lipsync_tests/jaw_rig/NES-03_Boat_L171.mp4` (test clip); `out/lipsync_tests/jaw_rig/sheets/filmstrip_L105.png` (consecutive frames of the final clip).

### NES-04_Dusk  (Nessie)

**Technique.** Same geometry as NES-01 (same pose, dusk lighting) with a darker, cooler cavity.

**Parameters.** Motion: rotation 3.1 deg about pivot [682, 379]. Pins: 2 point(s), falloff 40 px. Lip line 30 points, jaw outline 25 points. Interior: top `#030305`, floor `#1a1318`, floor strength 0.45, ambient 0.22. Drive: attack 40 ms, release 85 ms, smoothing 0.3. Region that may change: x 651-1104, y 379-688 (40847 px, 3.08 % of the frame).

**Lines.** 197, 199, 201 (274 frames; envelope correlation 0.79 to 0.91). Test line: 201.

**Checked.** Contact sheet; render enlarged 3.4x at the snout.

**Assessment.** As NES-01. The dark scene hides the cavity edge well. Status: `pass`, approved.

**Files.** `out/lipsync_tests/jaw_rig/sheets/NES-04_Dusk_sheet.png` (contact sheet); `out/lipsync_tests/jaw_rig/sheets/NES-04_Dusk_poses.png` (fixed openings); `out/lipsync_tests/jaw_rig/sheets/NES-04_Dusk_curve_L201.png` (curve against envelope); `out/lipsync_tests/jaw_rig/rig/NES-04_Dusk_rig.png` (rig drawn on the still); `out/lipsync_tests/jaw_rig/NES-04_Dusk_L201.mp4` (test clip).

### JACK-01_Base  (Laughing Jack)

**Technique.** Elastic lower jaw. The lip line follows the lower edge of the upper teeth; the lower lip and chin move down, pinned at the two mouth corners and along the jawline so that the face outline and the feather collar do not move. A dark interior shows between the upper teeth and the lower lip.

**Parameters.** Motion: drop [1.8, 7.5] px. Pins: 1 point(s), falloff 20 px; 1 point(s), falloff 20 px; 10 point(s), falloff 24 px. Lip line 10 points, jaw outline 10 points. Interior: top `#0c0808`, floor `#1c1110`, floor strength 0.7, ambient 0.3. Drive: attack 22 ms, release 50 ms. Region that may change: x 765-863, y 304-388 (5664 px, 0.43 % of the frame).

**Lines.** 82, 184 (146 frames; envelope correlation 0.87 to 0.91). Test line: 82.

**Checked.** Contact sheet; render enlarged about 5x during tuning.

**Assessment.** The grin, the make-up and the cone nose are untouched and the grin opens and relaxes with the speech. The face is small in the frame (the mouth is about 65 px wide), so the 7.5 px opening is visible but modest. No lower teeth appear because the artwork has none in this pose; none were invented. Status: `pass`, approved.

**Files.** `out/lipsync_tests/jaw_rig/sheets/JACK-01_Base_sheet.png` (contact sheet); `out/lipsync_tests/jaw_rig/sheets/JACK-01_Base_poses.png` (fixed openings); `out/lipsync_tests/jaw_rig/sheets/JACK-01_Base_curve_L082.png` (curve against envelope); `out/lipsync_tests/jaw_rig/rig/JACK-01_Base_rig.png` (rig drawn on the still); `out/lipsync_tests/jaw_rig/JACK-01_Base_L082.mp4` (test clip).

### JACK-02_Hand_Raised  (Laughing Jack)

**Technique.** Same rig as JACK-01 (same face, shifted by about 1 px).

**Parameters.** Motion: drop [1.8, 7.5] px. Pins: 1 point(s), falloff 20 px; 1 point(s), falloff 20 px; 10 point(s), falloff 24 px. Lip line 10 points, jaw outline 10 points. Interior: top `#0c0808`, floor `#1c1110`, floor strength 0.7, ambient 0.3. Drive: attack 22 ms, release 50 ms. Region that may change: x 765-863, y 305-390 (5690 px, 0.43 % of the frame).

**Lines.** 27, 80, 147 (275 frames; envelope correlation 0.77 to 0.88). Test line: 27.

**Checked.** Contact sheet; consecutive frames 8-19 of the final clip of line 147.

**Assessment.** As JACK-01. Status: `pass`, approved.

**Files.** `out/lipsync_tests/jaw_rig/sheets/JACK-02_Hand_Raised_sheet.png` (contact sheet); `out/lipsync_tests/jaw_rig/sheets/JACK-02_Hand_Raised_poses.png` (fixed openings); `out/lipsync_tests/jaw_rig/sheets/JACK-02_Hand_Raised_curve_L027.png` (curve against envelope); `out/lipsync_tests/jaw_rig/rig/JACK-02_Hand_Raised_rig.png` (rig drawn on the still); `out/lipsync_tests/jaw_rig/JACK-02_Hand_Raised_L027.mp4` (test clip); `out/lipsync_tests/jaw_rig/sheets/filmstrip_L147.png` (consecutive frames of the final clip).

### JACK-03_Laughing  (Laughing Jack)

**Technique.** Wide open laughing mouth. The upper teeth line is pinned; the lower teeth, lower lip and chin open further on loud syllables and close slightly between them, so the pose pulses with the laugh.

**Parameters.** Motion: drop [0.3, 5] px, may close by 0.5 of the travel. Pins: 8 point(s), falloff 10 px; 8 point(s), falloff 18 px. Lip line 8 points, jaw outline 8 points. Interior: top `#0c0808`, floor `#1c1110`, floor strength 0.7, ambient 0.3. Drive: attack 22 ms, release 50 ms, closes by 0.5 between syllables. Region that may change: x 1029-1103, y 241-301 (3343 px, 0.25 % of the frame).

**Lines.** 84 (110 frames; envelope correlation 0.88 to 0.88). Test line: 84.

**Checked.** Contact sheet; render enlarged during tuning; consecutive frames 6-17 of the final clip of line 84.

**Assessment.** Good: the laugh visibly pulses with the syllables and the mouth interior of the still is kept. Status: `pass`, approved.

**Files.** `out/lipsync_tests/jaw_rig/sheets/JACK-03_Laughing_sheet.png` (contact sheet); `out/lipsync_tests/jaw_rig/sheets/JACK-03_Laughing_poses.png` (fixed openings); `out/lipsync_tests/jaw_rig/sheets/JACK-03_Laughing_curve_L084.png` (curve against envelope); `out/lipsync_tests/jaw_rig/rig/JACK-03_Laughing_rig.png` (rig drawn on the still); `out/lipsync_tests/jaw_rig/JACK-03_Laughing_L084.mp4` (test clip); `out/lipsync_tests/jaw_rig/sheets/filmstrip_L084.png` (consecutive frames of the final clip).

## 6. Points for a decision

1. **Freddy's teeth.** The brief lists the teeth row among the parts that stay rigid. In all three stills the large teeth are set in the lower jaw (there is a dark gap above them and only two small stubs under the muzzle). The lower teeth therefore travel with the jaw; the upper stubs, the muzzle and the nose stay fixed. Keeping the large teeth still would have left the jaw sliding down behind a floating row of teeth.
2. **Lines 146 and 147.** They overlap in the master and carry the same sentence, so `146.wav` and `147.wav` each contain both voices; isolated stems were not supplied. Both clips were generated from the mixed audio and are marked `quality=review` with the reason in `notes`. They are `approved=true` because both characters speak the same words at the same time, so the mixed envelope suits both mouths; this follows the convention of the MuseTalk batch, where `review` remains approved. The production brief prefers not to drive two characters from mixed speech: to hold the clips back, set `"approved": false` for `146` and `147` under `line_overrides` in `config/jaw_rigs.json` and run `--lines 146,147`.
3. **NES-03.** Approved with the caveat in section 5. If it is judged too synthetic in the edit, set `"approved": false` in the `qa` block of the rig and run `--character nessie`; lines 105 and 171 then fall back to the still.

## 7. Limits of the method

- The drive follows loudness, spectral balance and syllable onsets. It does not recognise phonemes: lip closures for m, b and p are not guaranteed, and there are no rounded or spread lip shapes. The result is rhythm-accurate jaw movement, not phoneme-accurate lip-sync.
- Only the jaw region moves. Water under Nessie's jaw, drips hanging from it and the bow tie under Freddy's jaw do not react.
- The interiors are painted, not reconstructed: there is no tongue or far-side detail where the still showed a closed mouth.
- Clips are H.264 at CRF 15. Pixels outside the rig's region are identical to the still before encoding and differ only by codec noise afterwards.

## 8. Running and tuning

```
.venv/bin/python tools/production/jaw_rig.py --all                  # every line; skips clips that are up to date
.venv/bin/python tools/production/jaw_rig.py --all --force          # regenerate everything
.venv/bin/python tools/production/jaw_rig.py --lines 9,12,50
.venv/bin/python tools/production/jaw_rig.py --character nessie     # fazbear | squidward | nessie | jack
.venv/bin/python tools/production/jaw_rig.py --test --sheets        # one line per image + contact sheets, no status records
.venv/bin/python tools/production/jaw_rig.py --poses NES-02         # rig overlay and fixed openings for one image
```

A line is skipped when its clip exists and its status record is `ok` with the same `metrics.rig_hash`. The hash covers the rig, the character's drive settings, the line's own override and `ENGINE_VERSION`; bump `ENGINE_VERSION` in `jaw_rig.py` after changing the renderer itself. From Python: `generate_line(line, out_path=None, force=False)` returns the status record.

Keys of a rig in `config/jaw_rigs.json` (coordinates are pixels of the 1536x864 still):

| Key | Meaning |
|---|---|
| `lip_line` | the seam between the fixed upper part and the moving jaw, from one mouth corner (or the hinge) to the other end |
| `jaw_outline` | the rest of the jaw's boundary, continuing from the last lip point back to the first |
| `motion.pivot`, `motion.max_angle_deg` | hinge and rotation at full opening (positive is clockwise on screen) |
| `motion.drop_px` | translation [x, y] at full opening |
| `motion.close_travel` | open-mouth poses: how far the jaw may close below the rest pose, as a fraction of the travel; pair with `drive.close_amount` |
| `pins` | points or polylines where the motion is held at zero, blending to full motion over `falloff_px` |
| `protect` | polygons put back on top of the jaw (things in front of it) |
| `interior` | `top` and `floor` colours, `floor_px` and `floor_strength` (lift near the lower lip), `ambient`, `top_shade_px`, `mottle`, `end_alpha_fade`, `grain` |
| `matte` | `feather_px` (edge softness, default 1), `lip_inset_px` (fade-in of the jaw layer at the lip, default 1.2) |
| `drive` | per-rig overrides of the drive (`attack_ms`, `release_ms`, `servo_steps`, `smooth`, `close_amount`, `gate`, `rhythm_depth` and others listed in `DRIVE_DEFAULTS`) |
| `qa` | `quality`, `approved` and `notes` written to the status record of every line that uses the image |
| `test_line` | the line rendered by `--test` |

`line_overrides` at the top level changes `quality`, `approved` or `notes` for single lines.

## 9. Per line

| Line | Character | Image | Frames | Quality | Approved | Peak | Mean opening | Closed frames | Envelope corr. | Encode offset |
|---|---|---|---|---|---|---|---|---|---|---|
| 009 | fazbear | FAZ-01_Base | 59 | pass | yes | 1.00 | 0.54 | 6 | 0.88 | +0.045 |
| 012 | fazbear | FAZ-01_Base | 65 | pass | yes | 1.00 | 0.54 | 7 | 0.91 | +0.044 |
| 016 | fazbear | FAZ-03_Confused | 17 | pass | yes | 1.00 | 0.47 | 4 | 0.96 | +0.043 |
| 027 | jack | JACK-02_Hand_Raised | 45 | pass | yes | 0.99 | 0.47 | 4 | 0.88 | -0.015 |
| 050 | fazbear | FAZ-01_Base | 157 | pass | yes | 1.00 | 0.53 | 7 | 0.86 | +0.044 |
| 052 | fazbear | FAZ-03_Confused | 127 | pass | yes | 1.00 | 0.56 | 11 | 0.86 | +0.036 |
| 056 | fazbear | FAZ-01_Base | 79 | pass | yes | 1.00 | 0.53 | 7 | 0.88 | +0.045 |
| 058 | squidward | SQUID-01_Base | 46 | pass | yes | 1.00 | 0.46 | 7 | 0.84 | -0.133 |
| 070 | squidward | SQUID-01_Base | 76 | pass | yes | 1.00 | 0.39 | 15 | 0.87 | -0.134 |
| 072 | squidward | SQUID-01_Base | 330 | pass | yes | 1.00 | 0.36 | 74 | 0.89 | -0.133 |
| 074 | squidward | SQUID-02_Outrage | 36 | pass | yes | 1.00 | 0.35 | 2 | 0.83 | -0.018 |
| 076 | squidward | SQUID-03_Phone | 161 | pass | yes | 1.00 | 0.40 | 33 | 0.85 | -0.055 |
| 078 | squidward | SQUID-03_Phone | 40 | pass | yes | 1.00 | 0.43 | 6 | 0.93 | -0.054 |
| 079 | squidward | SQUID-04_Interview | 176 | pass | yes | 1.00 | 0.32 | 45 | 0.90 | -0.117 |
| 080 | jack | JACK-02_Hand_Raised | 156 | pass | yes | 1.00 | 0.48 | 6 | 0.77 | -0.016 |
| 082 | jack | JACK-01_Base | 26 | pass | yes | 1.00 | 0.44 | 5 | 0.91 | +0.045 |
| 084 | jack | JACK-03_Laughing | 110 | pass | yes | 1.00 | 0.37 | 4 | 0.88 | -0.039 |
| 097 | nessie | NES-02_Closeup | 65 | pass | yes | 0.99 | 0.42 | 8 | 0.85 | +0.005 |
| 099 | nessie | NES-01_Base | 74 | pass | yes | 1.00 | 0.54 | 3 | 0.69 | +0.024 |
| 101 | nessie | NES-02_Closeup | 127 | pass | yes | 1.00 | 0.49 | 2 | 0.73 | +0.005 |
| 103 | nessie | NES-01_Base | 30 | pass | yes | 0.93 | 0.48 | 4 | 0.85 | +0.025 |
| 105 | nessie | NES-03_Boat | 133 | pass | yes | 1.00 | 0.49 | 12 | 0.78 | +0.007 |
| 107 | nessie | NES-02_Closeup | 49 | pass | yes | 1.00 | 0.43 | 10 | 0.81 | +0.004 |
| 109 | nessie | NES-01_Base | 152 | pass | yes | 1.00 | 0.48 | 12 | 0.77 | +0.025 |
| 111 | nessie | NES-02_Closeup | 55 | pass | yes | 1.00 | 0.49 | 7 | 0.84 | +0.004 |
| 115 | fazbear | FAZ-02_Presentation | 74 | pass | yes | 1.00 | 0.47 | 8 | 0.88 | +0.038 |
| 117 | fazbear | FAZ-02_Presentation | 37 | pass | yes | 1.00 | 0.44 | 6 | 0.89 | +0.038 |
| 127 | squidward | SQUID-01_Base | 59 | pass | yes | 1.00 | 0.38 | 10 | 0.91 | -0.132 |
| 141 | fazbear | FAZ-01_Base | 50 | pass | yes | 1.00 | 0.50 | 3 | 0.85 | +0.045 |
| 144 | squidward | SQUID-01_Base | 58 | pass | yes | 1.00 | 0.51 | 3 | 0.83 | -0.132 |
| 146 | fazbear | FAZ-01_Base | 77 | review | yes | 1.00 | 0.54 | 5 | 0.91 | +0.045 |
| 147 | jack | JACK-02_Hand_Raised | 74 | review | yes | 1.00 | 0.55 | 2 | 0.87 | -0.016 |
| 158 | squidward | SQUID-02_Outrage | 38 | pass | yes | 1.00 | 0.29 | 2 | 0.77 | -0.017 |
| 160 | fazbear | FAZ-01_Base | 56 | pass | yes | 1.00 | 0.54 | 4 | 0.86 | +0.045 |
| 163 | fazbear | FAZ-03_Confused | 56 | pass | yes | 1.00 | 0.57 | 4 | 0.86 | +0.035 |
| 167 | nessie | NES-02_Closeup | 65 | pass | yes | 1.00 | 0.50 | 5 | 0.75 | +0.004 |
| 169 | nessie | NES-01_Base | 86 | pass | yes | 0.99 | 0.46 | 7 | 0.83 | +0.024 |
| 171 | nessie | NES-03_Boat | 106 | pass | yes | 1.00 | 0.49 | 10 | 0.81 | +0.006 |
| 177 | nessie | NES-01_Base | 44 | pass | yes | 0.93 | 0.52 | 4 | 0.94 | +0.024 |
| 182 | squidward | SQUID-01_Base | 52 | pass | yes | 1.00 | 0.38 | 14 | 0.92 | -0.133 |
| 184 | jack | JACK-01_Base | 120 | pass | yes | 1.00 | 0.48 | 11 | 0.87 | +0.045 |
| 186 | fazbear | FAZ-01_Base | 82 | pass | yes | 1.00 | 0.52 | 5 | 0.86 | +0.045 |
| 188 | squidward | SQUID-04_Interview | 137 | pass | yes | 1.00 | 0.38 | 23 | 0.88 | -0.117 |
| 190 | nessie | NES-01_Base | 172 | pass | yes | 1.00 | 0.45 | 24 | 0.87 | +0.024 |
| 194 | nessie | NES-01_Base | 45 | pass | yes | 1.00 | 0.52 | 3 | 0.75 | +0.025 |
| 197 | nessie | NES-04_Dusk | 110 | pass | yes | 1.00 | 0.34 | 21 | 0.91 | -0.021 |
| 199 | nessie | NES-04_Dusk | 113 | pass | yes | 1.00 | 0.49 | 8 | 0.83 | -0.021 |
| 201 | nessie | NES-04_Dusk | 51 | pass | yes | 1.00 | 0.45 | 8 | 0.79 | -0.021 |

Peak and mean opening are fractions of the rig's full travel; for the two open-mouth poses the mean is of the absolute value. Closed frames are frames at the rest pose. Encode offset is the mean difference, in 8-bit levels, between frame 0 of the encoded clip and the still.
