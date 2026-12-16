# SCP-4975 | Finishing brief

This is the two-file edition. First run python bootstrap.py /absolute/path/to/SCP-4975.mp3 --preview from this folder with NumPy, ffmpeg and ffprobe. Use the separately supplied MP3 even if its name changed. This generates the driving audio, mix and review movie locally. Run once on a fresh extraction, before edits. If the MP3 is already beside this folder you can use python bootstrap.py --preview.

Work from this directory. Read docs/PIPELINE.md and docs/EDIT_HE.md. Target a finished Hebrew short with 19,335 frames at 25 fps. Preserve the cold open and final blackout. Use the supplied three voices and 31 stills. Keep the master audio on one continuous timeline.

1. Inspect the installed MuseTalk repository and environment. Run python tools/check.py --source before edits. Source edits invalidate the corresponding hashes.
2. Run the four-reel pilot, inspect the results, then render the remaining reels. Keep original filenames and segment boundaries. Never feed the mix to the face model.
3. Run tools/finish.py and tools/check.py --final. Listen for drift at the end. Inspect mouth motion in the pilot and across listener holds. Report any unmet checks honestly.
4. Deliver output/SCP-4975.mp4, output/he.srt and a Hebrew QA report. Do not publish.

Use timeline/shots.csv as picture authority, timeline/turns.csv as speech authority, and timeline/segments.csv for reel offsets. The static review movie is only a pacing reference. Do not substitute test renders for missing footage. If GPU inference is unavailable, preserve progress and identify the exact missing dependency and runnable next command.
