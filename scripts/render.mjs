#!/usr/bin/env node
// npm run render — full, resumable render of the film to out/Laila_Lavan_1000.mp4
//
//   1. video only, in frame-range chunks  -> out/chunks/chunk_<from>-<to>.mp4 (+ .json)
//      A chunk is skipped when it exists and nothing it depends on has changed: the edit's source
//      (src/, timeline.json, lockfile, encoder settings), the pictures, and the lip-sync manifest
//      records + clip files of the lines spoken in that range.
//   2. chunks are joined without re-encoding and public/audio/master.wav is muxed once as AAC
//      (H.264, yuv420p, BT.709, faststart).
//
// Options
//   --from N --to N     render only frames [from, to); the result goes to
//                       out/Laila_Lavan_1000_f<from>-<to>.mp4 so it can never be mistaken for the film
//   --concurrency N     browser tabs rendering in parallel (default 1; 2 is the most a 4-core /
//                       15 GB machine should use while lip-sync generation is running)
//   --chunk N           frames per chunk (default 250 = 10 s)
//   --height 720        output 1280x720 instead of 1920x1080 (the composition stays 1920x1080 and is
//                       scaled by the renderer). 720p chunks are cached separately in out/chunks/720p
//   --force             re-render chunks even if they are up to date
//   --no-mux            stop after the chunks
//   --ready-only        render only the chunks whose dialogue lines all have a lip-sync result in the
//                       manifest (generated, failed or static by design), and do not join. Lets the
//                       render follow lip-sync generation without rendering anything twice.
import fs from 'node:fs';
import path from 'node:path';
import {
	FINAL_MP4,
	FPS,
	MASTER_WAV,
	OUT,
	exec,
	fileStamp,
	formatDuration,
	intArg,
	loadTimeline,
	nnn,
	parseArgs,
	probeVideo,
	rel,
	writeFileAtomic,
} from './lib/common.mjs';
import {DEFAULT_CHUNK_FRAMES, FULL_HEIGHT, HEIGHTS, chunkDir, chunkIsUpToDate, pad, renderPlan, sidecarOf} from './lib/chunks.mjs';
import {filmProps} from './lib/film-props.mjs';
import {DEFAULT_CONCURRENCY, MAX_SAFE_CONCURRENCY, openProject} from './lib/remotion.mjs';
import {ensureSrt} from './lib/srt.mjs';

const args = parseArgs();
const timeline = loadTimeline();
const total = timeline.durationInFrames;
const from = intArg(args.from, 0, 'from');
const to = intArg(args.to, total, 'to');
const concurrency = intArg(args.concurrency, DEFAULT_CONCURRENCY, 'concurrency');
const chunkSize = intArg(args.chunk, DEFAULT_CHUNK_FRAMES, 'chunk');
const height = intArg(args.height, FULL_HEIGHT, 'height');
if (!HEIGHTS.includes(height)) {
	console.error(`--height must be one of ${HEIGHTS.join(', ')}`);
	process.exit(2);
}
const scale = height / FULL_HEIGHT;
const CHUNKS = chunkDir(height);
if (from < 0 || to > total || from >= to) {
	console.error(`--from/--to must satisfy 0 <= from < to <= ${total}`);
	process.exit(2);
}
if (chunkSize < 25 || concurrency < 1) {
	console.error('--chunk must be at least 25 frames and --concurrency at least 1');
	process.exit(2);
}
if (concurrency > MAX_SAFE_CONCURRENCY) {
	console.log(`note: concurrency ${concurrency} is above ${MAX_SAFE_CONCURRENCY}, the highest value intended for a 4-core / 15 GB machine; every tab needs its own memory`);
}
const isFullFilm = from === 0 && to === total;
const output = isFullFilm ? FINAL_MP4 : path.join(OUT, `Laila_Lavan_1000_f${pad(from)}-${pad(to)}.mp4`);

if (!fs.existsSync(MASTER_WAV)) {
	console.error(`${rel(MASTER_WAV)} is missing: run "npm run prepare" first.`);
	process.exit(1);
}

const srt = ensureSrt(timeline);
console.log(`subtitles: ${rel(srt.file)} (${srt.cues} cues)`);

// ── what the picture depends on ────────────────────────────────────────────────────────────
const film = filmProps(timeline);
const snap = film.lip;
writeFileAtomic(path.join(OUT, '.cache', 'film-props.json'), JSON.stringify(film.props, null, 1));

// chunk plan on a fixed grid, so partial and full renders share chunk files
const plan = renderPlan({timeline, snapshot: snap.snapshot, silent: film.silent.snapshot, from, to, chunkSize, height});
const {chunks} = plan;
const isUpToDate = (c) => !args.force && chunkIsUpToDate(c);

fs.mkdirSync(CHUNKS, {recursive: true});
let todo = chunks.filter((c) => !isUpToDate(c));
const readyOnly = Boolean(args['ready-only']);
if (readyOnly) {
	// a line is pending while the manifest has no result for it yet
	const pending = (c) => {
		const startMs = (c.from * 1000) / FPS;
		const endMs = (c.to * 1000) / FPS;
		return timeline.lines.some((l) => {
			if (!(l.inMs < endMs && l.outMs > startMs)) {
				return false;
			}
			const rec = snap.manifest.lines[nnn(l.id)];
			return !rec || rec.status === 'missing';
		});
	};
	const waiting = todo.filter(pending).length;
	todo = todo.filter((c) => !pending(c));
	console.log(`--ready-only: ${waiting} chunk${waiting === 1 ? '' : 's'} still wait${waiting === 1 ? 's' : ''} for lip-sync`);
}
console.log(
	`frames ${from}–${to - 1} (${to - from} frames) at ${Math.round((1920 * height) / FULL_HEIGHT)}x${height} in ${chunks.length} chunk${chunks.length === 1 ? '' : 's'}: ` +
		`${chunks.length - todo.length} up to date, ${todo.length} to render (concurrency ${concurrency})`,
);

if (todo.length > 0) {
	const project = await openProject({inputProps: film.props});
	const started = Date.now();
	let framesDone = 0;
	const framesTodo = todo.reduce((n, c) => n + c.to - c.from, 0);
	try {
		for (const [i, c] of todo.entries()) {
			const part = c.file.replace(/\.mp4$/, '.part.mp4');
			const t0 = Date.now();
			await project.renderRange({from: c.from, to: c.to, output: part, concurrency, scale});
			const probe = probeVideo(part);
			if (!probe || probe.frames !== c.to - c.from || probe.height !== height) {
				throw new Error(
					`${rel(part)} has ${probe ? `${probe.frames} frames at ${probe.width}x${probe.height}` : 'no frames'}, expected ${c.to - c.from} at height ${height}`,
				);
			}
			fs.renameSync(part, c.file);
			writeFileAtomic(
				c.meta,
				JSON.stringify({key: c.key, from: c.from, to: c.to, frames: probe.frames, stamp: fileStamp(c.file)}, null, 1),
			);
			framesDone += c.to - c.from;
			const elapsed = (Date.now() - started) / 1000;
			const eta = (elapsed / framesDone) * (framesTodo - framesDone);
			console.log(
				`  [${i + 1}/${todo.length}] ${path.basename(c.file)}  ${((c.to - c.from) / ((Date.now() - t0) / 1000)).toFixed(1)} fps` +
					(framesDone < framesTodo ? `  about ${formatDuration(eta)} left` : ''),
			);
		}
	} finally {
		await project.close();
	}
}

if (args['no-mux'] || readyOnly) {
	console.log(readyOnly ? 'ready chunks are rendered (--ready-only: not joined)' : 'chunks are ready (--no-mux: not joined)');
	process.exit(0);
}

// ── join without re-encoding, add the master audio once ────────────────────────────────────
const list = path.join(CHUNKS, `concat_${pad(from)}-${pad(to)}.txt`);
fs.writeFileSync(list, chunks.map((c) => `file '${c.file.replace(/'/g, "'\\''")}'`).join('\n') + '\n');
const seconds = (to - from) / FPS;
const tmp = output.replace(/\.mp4$/, '.part.mp4');
await exec('ffmpeg', [
	'-y', '-v', 'error',
	'-f', 'concat', '-safe', '0', '-i', list,
	'-ss', (from / FPS).toFixed(3), '-t', seconds.toFixed(3), '-i', MASTER_WAV,
	'-map', '0:v:0', '-map', '1:a:0',
	'-c:v', 'copy',
	'-c:a', 'aac', '-b:a', '192k',
	'-t', seconds.toFixed(3),
	'-movflags', '+faststart',
	tmp,
]);
const final = probeVideo(tmp);
if (!final || final.frames !== to - from || !final.hasAudio) {
	throw new Error(
		`joined file is wrong: ${final ? `${final.frames} frames, audio ${final.hasAudio}` : 'unreadable'} (expected ${to - from} frames with audio)`,
	);
}
fs.renameSync(tmp, output);
writeFileAtomic(
	sidecarOf(output),
	JSON.stringify(
		{
			renderedAt: new Date().toISOString(),
			from,
			to,
			frames: final.frames,
			chunkFrames: chunkSize,
			height,
			planKey: plan.key,
			stamp: fileStamp(output),
			lipsyncSource: snap.snapshot.source,
			lipsyncClips: Object.keys(snap.snapshot.clips),
			silentSegments: film.silent.snapshot.segments.map((x) => x.id),
		},
		null,
		1,
	),
);
console.log(
	`${rel(output)}: ${final.frames} frames, ${final.duration.toFixed(3)} s, ${final.codec}/${final.pixFmt}, ` +
		`${(fs.statSync(output).size / 1e6).toFixed(1)} MB`,
);
if (isFullFilm) {
	console.log('next: npm run validate');
}
