#!/usr/bin/env node
// npm run preview — representative preview renders with sound, to out/previews/
// (CLAUDE.md: check these before the full render: Hebrew, overlaps, face position, reaction timing).
//
//   npm run preview                      all five ranges
//   npm run preview -- --only 019,166    only the named ranges
//   npm run preview -- --silent          the cuts into and out of the silent characters' reaction
//                                        clips, half a second on each side, to out/previews/silent/
//   npm run preview -- --concurrency 2   (default 1: safe on a 4-core / 15 GB machine)
import fs from 'node:fs';
import path from 'node:path';
import {MASTER_WAV, OUT, formatDuration, intArg, loadTimeline, msToFrame, parseArgs, probeVideo, rel} from './lib/common.mjs';
import {filmProps} from './lib/film-props.mjs';
import {DEFAULT_CONCURRENCY, openProject} from './lib/remotion.mjs';
import {ensureSrt} from './lib/srt.mjs';

/** name, first line, last line, and what to look at. One second of handle on each side. */
export const PREVIEW_RANGES = [
	{name: '019', first: 19, last: 19, look: 'Jason and Slender Man answer in silence'},
	{name: '087-089', first: 87, last: 89, look: 'signal interference after 087, "זהו?", Bigfoot'},
	{name: '145-149', first: 145, last: 149, look: 'count-in, split screen 146/147, recording indicator, "קאט"'},
	{name: '166-167', first: 166, last: 167, look: 'held look through the silence, Nessie revealed at 167'},
	{name: '195-202', first: 195, last: 202, look: 'closing credit, post-credits scene, final fade'},
];
const HANDLE_FRAMES = 25;

const SILENT_HANDLE_FRAMES = 13; // half a second on each side of a cut
const SILENT_JOIN_GAP = 150; // segments closer than this share one preview

const args = parseArgs();
const timeline = loadTimeline();
const concurrency = intArg(args.concurrency, DEFAULT_CONCURRENCY, 'concurrency');
const only = args.only && args.only !== true ? String(args.only).split(',').map((s) => s.trim()) : null;
if (!fs.existsSync(MASTER_WAV)) {
	console.error(`${rel(MASTER_WAV)} is missing: run "npm run prepare" first.`);
	process.exit(1);
}

ensureSrt(timeline);
const film = filmProps(timeline);
const lineById = new Map(timeline.lines.map((l) => [l.id, l]));

/** Frame ranges to render: [{name, from, to, look}] */
let ranges;
let dir = path.join(OUT, 'previews');
if (args.silent) {
	dir = path.join(dir, 'silent');
	// from the manifest itself, so a segment that fell back to a still is previewed as well
	const segments = [...(film.silent.manifest?.segments ?? [])].sort((a, b) => a.fromFrame - b.fromFrame);
	const groups = [];
	for (const s of segments) {
		const last = groups[groups.length - 1];
		if (last && s.fromFrame - last.to <= SILENT_JOIN_GAP) {
			last.to = s.toFrame;
			last.ids.push(s.id);
		} else {
			groups.push({from: s.fromFrame, to: s.toFrame, ids: [s.id]});
		}
	}
	ranges = groups.map((g) => {
		const from = Math.max(0, g.from - SILENT_HANDLE_FRAMES);
		const to = Math.min(timeline.durationInFrames, g.to + SILENT_HANDLE_FRAMES);
		return {name: `${from}-${to}`, from, to, look: `reaction clips: ${g.ids.join(', ')}`};
	});
} else {
	ranges = PREVIEW_RANGES.map((r) => ({
		...r,
		from: Math.max(0, msToFrame(lineById.get(r.first).inMs) - HANDLE_FRAMES),
		to: Math.min(timeline.durationInFrames, msToFrame(lineById.get(r.last).outMs) + HANDLE_FRAMES),
	}));
}
const all = ranges;
ranges = ranges.filter((r) => !only || only.some((o) => r.name.startsWith(o)));
if (ranges.length === 0) {
	console.error(`Nothing to render. Ranges: ${all.map((r) => r.name).join(', ') || 'none (no silent manifest: run "npm run prepare")'}`);
	process.exit(2);
}

fs.mkdirSync(dir, {recursive: true});
const project = await openProject({inputProps: film.props});
const summary = [];
try {
	for (const r of ranges) {
		const {from, to} = r;
		const output = path.join(dir, `preview_${r.name}.mp4`);
		const t0 = Date.now();
		process.stdout.write(`preview ${r.name}: frames ${from}–${to - 1} (${to - from} frames) ... `);
		await project.renderRange({from, to, output, concurrency, withAudio: true});
		const probe = probeVideo(output);
		const ok = probe && probe.frames === to - from && probe.hasAudio;
		const secs = (Date.now() - t0) / 1000;
		console.log(`${ok ? 'ok' : 'PROBLEM'} in ${formatDuration(secs)} (${((to - from) / secs).toFixed(1)} fps)`);
		summary.push({name: r.name, look: r.look, from, to, file: rel(output), frames: probe?.frames ?? null, hasAudio: probe?.hasAudio ?? false, ok: Boolean(ok)});
	}
} finally {
	await project.close();
}
// keep the record of ranges rendered earlier (npm run preview -- --only ...)
const recordFile = path.join(dir, 'previews.json');
let earlier = [];
try {
	earlier = JSON.parse(fs.readFileSync(recordFile, 'utf8')).previews ?? [];
} catch {
	// first run
}
const merged = all.map((r) => summary.find((s) => s.name === r.name) ?? earlier.find((s) => s.name === r.name)).filter(Boolean);
fs.writeFileSync(
	recordFile,
	JSON.stringify(
		{
			renderedAt: new Date().toISOString(),
			lipsyncClipsInUse: Object.keys(film.props.lipsync.clips),
			silentSegmentsInUse: film.props.silent.segments.map((s) => s.id),
			previews: merged,
		},
		null,
		1,
	),
);
for (const s of summary) {
	console.log(`  ${s.file}  ${s.look}`);
}
if (summary.some((s) => !s.ok)) {
	process.exit(1);
}
