#!/usr/bin/env node
// npm run validate — automatic QA. Writes out/QA.md and exits non-zero on a hard failure.
//
//   npm run validate                   everything; the final MP4 is checked when it exists
//   npm run validate -- --strict       a missing final MP4 and missing lip-sync clips also fail
//   npm run validate -- --video FILE   check a partial render (npm run render -- --from A --to B)
//                                      instead of the final film; the range is read from its name
//   npm run validate -- --no-decode    skip the full decode of the MP4 (black frames, audio offset)
//   npm run validate -- --stills       also render the review frames to out/qa_stills/
//
// Levels: PASS, FAIL (hard failure, exit code 1), WARN (look at it), PENDING (work that has not
// been done yet: no final MP4, lines without an approved lip-sync clip), INFO.
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import * as fontkit from 'fontkit';
import {
	CHARACTERS,
	DIALOGUE,
	FINAL_MP4,
	FINAL_SRT,
	FPS,
	FRAME_MS,
	LIPSYNC,
	MASTER_MP3,
	MASTER_WAV,
	OUT,
	PUBLIC,
	QA_REPORT,
	ROOT,
	SILENT_FOLDERS,
	expectedFrames,
	ffprobe,
	listFiles,
	loadTimeline,
	nnn,
	parseArgs,
	probeVideo,
	rel,
	sha256File,
	tc,
	writeFileAtomic,
} from './lib/common.mjs';
import {DEFAULT_CHUNK_FRAMES, renderPlan, sidecarOf} from './lib/chunks.mjs';
import {loadEditReport} from './lib/edit-report.mjs';
import {lipsyncSnapshot} from './lib/lipsync-snapshot.mjs';
import {SILENT_CONFIG, SILENT_MANIFEST, SILENT_SOURCES, silentSnapshot} from './lib/silent-snapshot.mjs';
import {MAX_ROW_CHARS, MERGED_LINES, checkSrt, ensureSrt, visibleLength} from './lib/srt.mjs';

const args = parseArgs();
const strict = Boolean(args.strict);
const timeline = loadTimeline();
const started = Date.now();

// ── result collection ────────────────────────────────────────────────────────────────────────
const sections = [];
let current = null;
const section = (title, intro = '') => {
	current = {title, intro, rows: [], extra: []};
	sections.push(current);
};
const add = (level, name, detail = '') => current.rows.push({level, name, detail: String(detail)});
const pass = (name, detail) => add('PASS', name, detail);
const fail = (name, detail) => add('FAIL', name, detail);
const warn = (name, detail) => add('WARN', name, detail);
const info = (name, detail) => add('INFO', name, detail);
const pending = (name, detail) => add('PENDING', name, detail);
const expect = (ok, name, detail, failDetail) => (ok ? pass(name, detail) : fail(name, failDetail ?? detail));
const sample = (list, n = 12) => (list.length > n ? `${list.slice(0, n).join(', ')} and ${list.length - n} more` : list.join(', '));
const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
const table = (head, rows) =>
	[`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`)].join('\n');

// ── 1. timeline ──────────────────────────────────────────────────────────────────────────────
section('1. Timeline', 'timeline.json is the source of truth for every cut and every line.');
{
	const {lines, shots} = timeline;
	expect(
		lines.length === 202 && lines.every((l, i) => l.id === i + 1),
		'202 dialogue lines with consecutive ids',
		`${lines.length} lines, ids ${lines[0]?.id}–${lines[lines.length - 1]?.id}`,
	);
	const badLines = lines.filter((l) => !(l.outMs > l.inMs) || !l.image || !l.text?.trim());
	expect(badLines.length === 0, 'Every line has a picture, text and a positive duration', `${lines.length} lines checked`, `lines ${sample(badLines.map((l) => l.id))}`);
	const tagged = lines.filter((l) => /\[[^\]]*\]/.test(l.text));
	expect(tagged.length === 0, 'Line text carries no performance tags', 'the `text` field is clean (tags live only in `performance`)', `lines ${sample(tagged.map((l) => l.id))}`);
	const overlaps = [];
	for (let i = 1; i < lines.length; i++) {
		if (lines[i].inMs < lines[i - 1].outMs) {
			overlaps.push([lines[i - 1].id, lines[i].id]);
		}
	}
	const unexpected = overlaps.filter(([a, b]) => !(a === MERGED_LINES[0] && b === MERGED_LINES[1]));
	expect(
		unexpected.length === 0,
		'Lines do not overlap, except 146/147 which are spoken together',
		overlaps.length ? `overlapping pairs: ${overlaps.map((p) => p.join('/')).join(', ')}` : 'no overlaps',
		`unexpected overlaps: ${unexpected.map((p) => p.join('/')).join(', ')}`,
	);
	expect(
		timeline.fps === FPS && timeline.durationInFrames === Math.round(timeline.durationMs / FRAME_MS),
		'25 fps, duration in frames matches duration in milliseconds',
		`${timeline.durationInFrames} frames = ${(timeline.durationMs / 1000).toFixed(3)} s`,
	);
	const gaps = [];
	shots.forEach((s, i) => {
		const prevEnd = i === 0 ? 0 : shots[i - 1].toFrame;
		if (s.fromFrame !== prevEnd) {
			gaps.push(`shot ${i}: starts at ${s.fromFrame}, previous ends at ${prevEnd}`);
		}
	});
	if (shots.length && shots[shots.length - 1].toFrame !== timeline.durationInFrames) {
		gaps.push(`last shot ends at ${shots[shots.length - 1].toFrame}, film ends at ${timeline.durationInFrames}`);
	}
	expect(gaps.length === 0, 'Shots cover the film without gaps or overlaps', `${shots.length} shots, frames 0–${timeline.durationInFrames - 1}`, sample(gaps, 6));
	// a cut that falls exactly between two frames may be rounded either way: allow half a frame
	const offGrid = shots.map((s, i) => ({s, i})).filter(({s}) => Math.abs(s.fromFrame - s.at / FRAME_MS) > 0.5 || Math.abs(s.toFrame - s.end / FRAME_MS) > 0.5 || s.toFrame <= s.fromFrame);
	const onHalf = shots.filter((s) => Math.abs(s.fromFrame - s.at / FRAME_MS) === 0.5).length;
	expect(offGrid.length === 0, 'Shot frames agree with their millisecond times', `every cut is within half a frame of its time (${onHalf} cuts fall exactly between two frames)`, `shots ${sample(offGrid.map((x) => x.i))}`);
	const known = new Set(['hold', 'push', 'split', 'credits']);
	const odd = shots.map((s, i) => ({s, i})).filter(({s}) => !known.has(s.action) || (s.action === 'split' && !s.right));
	expect(odd.length === 0, 'Shot actions are known (hold, push, split, credits)', Object.entries(shots.reduce((m, s) => ({...m, [s.action]: (m[s.action] ?? 0) + 1}), {})).map(([k, v]) => `${k} ${v}`).join(', '), `shots ${sample(odd.map((x) => x.i))}`);
	const shortest = shots.map((s, i) => ({i, n: s.toFrame - s.fromFrame})).sort((a, b) => a.n - b.n)[0];
	info('Shortest shot', `shot ${shortest.i}: ${shortest.n} frames`);
}

// ── 2. assets ────────────────────────────────────────────────────────────────────────────────
section('2. Source assets', 'Pictures, dialogue segments and the master audio.');
const wavInfo = (file) => {
	const fd = fs.openSync(file, 'r');
	try {
		const size = fs.fstatSync(fd).size;
		const head = Buffer.alloc(Math.min(size, 1 << 16));
		fs.readSync(fd, head, 0, head.length, 0);
		if (head.toString('ascii', 0, 4) !== 'RIFF' || head.toString('ascii', 8, 12) !== 'WAVE') {
			return null;
		}
		let pos = 12;
		let fmt = null;
		while (pos + 8 <= head.length) {
			const id = head.toString('ascii', pos, pos + 4);
			const len = head.readUInt32LE(pos + 4);
			if (id === 'fmt ') {
				fmt = {format: head.readUInt16LE(pos + 8), channels: head.readUInt16LE(pos + 10), rate: head.readUInt32LE(pos + 12), blockAlign: head.readUInt16LE(pos + 20), bits: head.readUInt16LE(pos + 22)};
			} else if (id === 'data' && fmt) {
				const bytes = Math.min(len, size - pos - 8);
				return {...fmt, ms: (bytes / fmt.blockAlign / fmt.rate) * 1000};
			}
			pos += 8 + len + (len % 2);
		}
		return null;
	} finally {
		fs.closeSync(fd);
	}
};
{
	const referenced = new Set();
	for (const l of timeline.lines) {
		referenced.add(l.image);
	}
	for (const s of timeline.shots) {
		referenced.add(s.image);
		if (s.right) {
			referenced.add(s.right);
		}
	}
	const missing = [...referenced].filter((img) => !fs.existsSync(path.join(CHARACTERS, img)));
	expect(missing.length === 0, 'Every picture named in the timeline exists', `${referenced.size} pictures referenced`, `missing: ${sample(missing, 8)}`);
	const onDisk = listFiles(CHARACTERS).filter((f) => /\.(jpe?g|png)$/i.test(f));
	const sizes = new Map();
	const wrongSize = [];
	for (const f of onDisk) {
		const v = ffprobe(f)?.streams?.find((s) => s.codec_type === 'video');
		const key = v ? `${v.width}x${v.height}` : 'unreadable';
		sizes.set(key, (sizes.get(key) ?? 0) + 1);
		if (!v || Math.abs(v.width / v.height - 16 / 9) > 0.002) {
			wrongSize.push(rel(f));
		}
	}
	expect(wrongSize.length === 0, 'All pictures are readable and 16:9', [...sizes].map(([k, n]) => `${n} × ${k}`).join(', '), `not 16:9 or unreadable: ${sample(wrongSize, 6)}`);
	const unused = onDisk.map((f) => path.relative(CHARACTERS, f).split(path.sep).join('/')).filter((p) => !referenced.has(p));
	info('Pictures on disk', `${onDisk.length} files, ${unused.length} not used by the timeline${unused.length ? `: ${sample(unused, 8)}` : ''}`);

	// one character per speaker (identity consistency of the casting)
	const folderOf = (img) => img.split('/')[0];
	const bySpeaker = new Map();
	const byFolder = new Map();
	for (const l of timeline.lines) {
		bySpeaker.set(l.speaker, (bySpeaker.get(l.speaker) ?? new Set()).add(folderOf(l.image)));
		byFolder.set(folderOf(l.image), (byFolder.get(folderOf(l.image)) ?? new Set()).add(l.speaker));
	}
	const mixed = [...bySpeaker].filter(([, f]) => f.size > 1).map(([s, f]) => `${s}: ${[...f].join(' + ')}`);
	const shared = [...byFolder].filter(([, s]) => s.size > 1).map(([f, s]) => `${f}: ${[...s].join(' + ')}`);
	expect(mixed.length === 0 && shared.length === 0, 'Each speaker always appears as the same character', `${bySpeaker.size} speakers, ${byFolder.size} character folders, one to one`, [...mixed, ...shared].join('; '));
	const silentSpeaking = timeline.lines.filter((l) => SILENT_FOLDERS.has(folderOf(l.image)));
	expect(silentSpeaking.length === 0, 'Silent characters have no dialogue lines', 'Slender Man, Jason, Art, Huggy Wuggy and Tails Doll never speak, so no clip can be laid over them', `lines ${sample(silentSpeaking.map((l) => l.id))}`);

	const missingWav = [];
	const wrongWav = [];
	for (const l of timeline.lines) {
		const f = path.join(DIALOGUE, `${nnn(l.id)}.wav`);
		if (!fs.existsSync(f)) {
			missingWav.push(nnn(l.id));
			continue;
		}
		const w = wavInfo(f);
		if (!w || Math.abs(w.ms - (l.outMs - l.inMs)) > 2 || w.rate !== 16000 || w.channels !== 1) {
			wrongWav.push(`${nnn(l.id)} (${w ? `${w.ms.toFixed(0)} ms, ${w.rate} Hz, ${w.channels} ch` : 'unreadable'}; line is ${l.outMs - l.inMs} ms)`);
		}
	}
	expect(missingWav.length === 0, 'All 202 dialogue segments exist', 'public/dialogue/001.wav – 202.wav', `missing: ${sample(missingWav)}; run "npm run prepare"`);
	expect(wrongWav.length === 0, 'Dialogue segments are 16 kHz mono and as long as their line (±2 ms)', `${timeline.lines.length - missingWav.length} files checked`, sample(wrongWav, 6));

	if (!fs.existsSync(MASTER_WAV)) {
		fail('Master audio public/audio/master.wav', 'missing; run "npm run prepare"');
	} else {
		const w = wavInfo(MASTER_WAV);
		expect(Boolean(w) && Math.abs(w.ms - timeline.durationMs) <= 1, 'Master audio is exactly as long as the film', w ? `${(w.ms / 1000).toFixed(3)} s, ${w.rate} Hz, ${w.channels} ch, ${w.bits} bit` : 'unreadable', w ? `${(w.ms / 1000).toFixed(3)} s, expected ${(timeline.durationMs / 1000).toFixed(3)} s` : 'unreadable');
	}
	if (fs.existsSync(MASTER_MP3) && timeline.sha256) {
		expect(sha256File(MASTER_MP3) === timeline.sha256, 'Master MP3 is the file the timeline was made for (SHA-256)', timeline.sha256.slice(0, 16) + '…');
	} else {
		info('Master MP3 checksum', 'not checked (file or checksum absent)');
	}
}

// ── 3. the edit ──────────────────────────────────────────────────────────────────────────────
section('3. Edit: camera, graphics timing and overlay plan', 'Computed from the modules the film is rendered from (src/qa/edit-report.ts).');
const silent = silentSnapshot();
let edit = null;
try {
	edit = await loadEditReport(silent.snapshot);
	for (const c of edit.checks) {
		expect(c.ok, c.name, c.detail);
	}
	const still = edit.shots.filter((s) => s.staticFraming);
	const replacedShots = edit.shots.filter((s) => s.replacedFrames > 0);
	if (replacedShots.length) {
		info('Reaction clips', `${replacedShots.length} shots have their picture replaced by a reaction clip (shots ${replacedShots.map((s) => s.index).join(', ')}); the camera move written for them is not visible there`);
	}
	info('Camera', `${edit.shots.length - still.length} shots move (push, zoom or punch-in), ${still.length} keep a fixed framing; ${edit.shots.filter((s) => s.directed).length} have a written direction in src/direction/camera.ts`);
} catch (err) {
	fail('The edit modules load and agree with the timeline', String(err.message ?? err).split('\n')[0]);
}
{
	// sound: the master is mounted once and nothing else can make a sound
	const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
	const film = listFiles(path.join(ROOT, 'src')).filter((f) => /\.tsx?$/.test(f) && !f.includes(`${path.sep}qa${path.sep}`));
	let audioTags = 0;
	const audioFiles = [];
	const unmuted = [];
	for (const f of film) {
		const code = strip(fs.readFileSync(f, 'utf8'));
		const n = (code.match(/<(Audio|Html5Audio)\b/g) ?? []).length;
		if (n) {
			audioTags += n;
			audioFiles.push(rel(f));
		}
		for (const m of code.matchAll(/<(OffthreadVideo|Video|Html5Video)\b([^>]*)>/g)) {
			if (!/\bmuted\b/.test(m[2])) {
				unmuted.push(`${rel(f)}: <${m[1]}>`);
			}
		}
	}
	expect(audioTags === 1, 'The master audio is mounted exactly once', `one <Audio> element, in ${audioFiles.join(', ')}`, `${audioTags} audio elements in ${audioFiles.join(', ') || 'no file'}`);
	expect(unmuted.length === 0, 'Every video element is muted', 'lip-sync clips and reaction clips cannot add sound', unmuted.join('; '));
	if (edit) {
		expect(edit.durationInFrames === 21949 && timeline.durationInFrames === 21949, 'The composition is still 21,949 frames long', `${edit.durationInFrames} frames at ${edit.fps} fps`);
	}
}

// ── 4. typography ────────────────────────────────────────────────────────────────────────────
section('4. Hebrew typography and wording', 'Glyph coverage is checked here; right-to-left layout is checked by eye on the review frames (see the end of this report).');
if (edit) {
	const fontsSrc = fs.readFileSync(path.join(ROOT, 'src', 'fonts.ts'), 'utf8');
	const fontFiles = [...fontsSrc.matchAll(/from '(@fontsource\/[^']+\.woff2)'/g)].map((m) => path.join(ROOT, 'node_modules', m[1]));
	const parseRange = (name) => {
		const m = new RegExp(`${name}\\s*=\\s*'([^']+)'`).exec(fontsSrc.replace(/'\s*\+\s*'/g, '').replace(/=\s*\n\s*'/g, "= '"));
		return (m ? m[1] : '').split(',').map((r) => r.trim().replace(/^U\+/i, '').split('-').map((h) => parseInt(h, 16))).filter((r) => Number.isFinite(r[0]));
	};
	const ranges = {hebrew: parseRange('HEBREW_RANGE'), latin: parseRange('LATIN_RANGE')};
	const inRange = (cp, list) => list.some(([a, b = a]) => cp >= a && cp <= b);
	const missingFiles = fontFiles.filter((f) => !fs.existsSync(f));
	expect(fontFiles.length > 0 && missingFiles.length === 0, 'Fonts are bundled locally (no network at render time)', `${fontFiles.length} WOFF2 files from the pinned @fontsource packages (Heebo, Gveret Levin; SIL OFL 1.1)`, `missing: ${sample(missingFiles.map(rel), 4)}; run "npm install"`);

	// characters that are drawn as text: the wording file plus any literal left in a component
	const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
	const componentFiles = listFiles(path.join(ROOT, 'src')).filter((f) => /\.tsx$/.test(f));
	const literal = new Set();
	const wordingOutside = [];
	for (const f of componentFiles) {
		const code = stripComments(fs.readFileSync(f, 'utf8'));
		for (const ch of code) {
			if (ch.codePointAt(0) > 0x7f) {
				literal.add(ch);
			}
		}
		if (/[\u05D0-\u05EA]/.test(code)) {
			wordingOutside.push(rel(f));
		}
	}
	expect(wordingOutside.length === 0, 'All wording lives in src/direction/graphics.ts', `${edit.texts.length} strings; components contain no Hebrew literals`, `Hebrew literals in ${wordingOutside.join(', ')}`);

	const open = (f) => {
		try {
			return fontkit.openSync(f);
		} catch {
			return null;
		}
	};
	const faces = fontFiles.filter((f) => fs.existsSync(f)).map((f) => ({file: path.basename(f), subset: /-hebrew-/.test(f) ? 'hebrew' : 'latin', family: /gveret/.test(f) ? 'Gveret Levin' : 'Heebo', font: open(f)}));
	const unreadable = faces.filter((f) => !f.font);
	const problems = [];
	const needs = [
		{family: 'Heebo', chars: new Set([...edit.texts.join(''), ...literal])},
		{family: 'Gveret Levin', chars: new Set(edit.texts.filter((t) => /שניכם/.test(t)).join(''))},
	];
	let checked = 0;
	for (const need of needs) {
		for (const ch of need.chars) {
			const cp = ch.codePointAt(0);
			if (ch === ' ' || cp === 0xa0) {
				continue;
			}
			const subset = inRange(cp, ranges.hebrew) ? 'hebrew' : inRange(cp, ranges.latin) ? 'latin' : null;
			if (!subset) {
				problems.push(`${need.family}: U+${cp.toString(16).toUpperCase().padStart(4, '0')} "${ch}" is outside the loaded ranges`);
				continue;
			}
			for (const face of faces.filter((f) => f.font && f.family === need.family && f.subset === subset)) {
				checked++;
				if (!face.font.hasGlyphForCodePoint(cp)) {
					problems.push(`${face.file}: no glyph for U+${cp.toString(16).toUpperCase().padStart(4, '0')} "${ch}"`);
				}
			}
		}
	}
	expect(unreadable.length === 0 && problems.length === 0 && checked > 0, 'Every character shown on screen has a glyph in the bundled fonts', `${checked} character/face pairs checked (Hebrew letters, geresh, digits, punctuation, separators)`, sample([...unreadable.map((f) => `${f.file} cannot be read`), ...problems], 8));

	const voiceNames = [...new Set(timeline.lines.map((l) => l.speaker))].filter((s) => /[a-z]/i.test(s));
	const tags = [...new Set(timeline.lines.flatMap((l) => [...l.performance.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1].toLowerCase())))];
	const leaks = edit.texts.filter((t) => /[[\]]/.test(t) || voiceNames.some((v) => t.toLowerCase().includes(v.toLowerCase())) || tags.includes(t.toLowerCase()));
	expect(leaks.length === 0, 'No performance tags or voice names on screen', `${tags.length} distinct tags and ${voiceNames.length} voice name(s) checked against the wording`, `found: ${leaks.join(', ')}`);
	current.extra.push('On-screen wording:\n\n' + edit.texts.map((t) => `- ${t}`).join('\n'));
} else {
	warn('Typography checks', 'skipped: the edit report could not be built');
}

// ── 5. subtitles ─────────────────────────────────────────────────────────────────────────────
section('5. Subtitles', 'Hebrew SRT written from the `text` field of timeline.json.');
{
	const srt = ensureSrt(timeline);
	const text = fs.readFileSync(FINAL_SRT, 'utf8');
	const {cues, problems} = checkSrt(text);
	expect(problems.length === 0, 'SRT is well formed', `${rel(FINAL_SRT)}: ${cues.length} cues, UTF-8`, sample(problems, 6));
	const last = cues[cues.length - 1];
	expect(cues.length > 0 && cues[0].start === timeline.lines[0].inMs && last.end <= timeline.durationMs, 'Cues start with line 001 and end inside the film', `${tc(cues[0]?.start ?? 0)} – ${tc(last?.end ?? 0)}`);
	const merged = cues.filter((c) => c.start === Math.min(...MERGED_LINES.map((id) => timeline.lines[id - 1].inMs)));
	expect(merged.length === 1, 'Lines 146 and 147 share one cue', merged.length === 1 ? `${tc(merged[0].start)} – ${tc(merged[0].end)}` : `${merged.length} cues start with line 146`);
	const longRows = cues.flatMap((c) => c.rows).filter((r) => visibleLength(r) > MAX_ROW_CHARS);
	if (longRows.length) {
		const longest = Math.max(...longRows.map(visibleLength));
		(longest > MAX_ROW_CHARS + 2 ? warn : info)(`Rows longer than ${MAX_ROW_CHARS} characters`, `${longRows.length} row(s), longest ${longest} characters`);
	} else {
		pass(`No row is longer than ${MAX_ROW_CHARS} characters`, `${cues.length} cues`);
	}
	info('Timing inside long lines is approximate', `${srt.approximate.length} lines are split at punctuation and share the line's time in proportion to text length (no word timings exist): ${srt.approximate.join(', ')}. Line starts and ends are exact.`);
}

// ── 6. lip-sync ──────────────────────────────────────────────────────────────────────────────
section('6. Lip-sync clips', 'What the edit will use right now, from public/lipsync/manifest.json and the clip files themselves (docs/LIPSYNC_CONTRACT.md). Face detection and face selection are checked by the generator; its own report is out/lipsync_coverage.md.');
const snap = lipsyncSnapshot(timeline);
{
	const {rows, manifest} = snap;
	const used = rows.filter((r) => r.used);
	if (!manifest.exists) {
		pending('Manifest', 'public/lipsync/manifest.json does not exist yet: every shot shows its still');
	} else if (manifest.error) {
		fail('Manifest', manifest.error);
	} else {
		pass('Manifest is readable', `${Object.keys(manifest.lines).length} records${manifest.generatedAt ? `, generated ${manifest.generatedAt}` : ''}`);
	}
	const broken = [];
	for (const r of rows) {
		const rec = r.record;
		if (!rec || rec.status !== 'ok' || rec.approved !== true || rec.method === 'static') {
			continue;
		}
		const line = timeline.lines[r.id - 1];
		const want = expectedFrames(line);
		const p = r.probe;
		const issues = [];
		if (!p) {
			issues.push(r.reason);
		} else {
			if (p.frames !== want) {
				issues.push(`${p.frames} frames, expected ${want}`);
			}
			if (p.width !== 1536 || p.height !== 864) {
				issues.push(`${p.width}x${p.height}, expected 1536x864`);
			}
			if (Math.abs(p.fps - FPS) > 1e-6) {
				issues.push(`${p.fps} fps`);
			}
			if (p.hasAudio) {
				issues.push('has an audio track');
			}
			if (p.codec !== 'h264' || p.pixFmt !== 'yuv420p') {
				issues.push(`${p.codec}/${p.pixFmt}`);
			}
		}
		if (SILENT_FOLDERS.has(line.image.split('/')[0])) {
			issues.push('clip for a silent character');
		}
		if (issues.length) {
			broken.push(`${nnn(r.id)}: ${issues.join(', ')}`);
		}
	}
	const approvedCount = rows.filter((r) => r.record?.status === 'ok' && r.record?.approved === true && r.record?.method !== 'static').length;
	expect(broken.length === 0, 'Approved clips match the contract (frame count, 1536x864, 25 fps, H.264 yuv420p, no audio)', `${approvedCount} approved clip(s) checked`, sample(broken, 8));
	if (used.length) {
		const masked = used.filter((r) => r.region);
		const offsets = used.map((r) => r.measured?.offset).filter(Number.isFinite).sort((x, y) => x - y);
		const still = used.filter((r) => r.measured && !r.measured.box);
		(masked.length === used.length ? pass : warn)(
			'Clips are shown only in the face region; the rest of the frame stays the still',
			`${masked.length} of ${used.length} clips are masked to the face box from the manifest joined with the area measured to move (soft edge of 24 source pixels)` +
				(masked.length < used.length ? `; shown whole-frame: ${sample(used.filter((r) => !r.region).map((r) => nnn(r.id)))}` : ''),
		);
		if (offsets.length) {
			// Measured in rendered frames on 15 Dec 2026 (line 006, whole-frame overlay against the still):
			// mean RGB difference −0.65 / −1.31 / −0.98 levels, luma −1.1. Remotion shows the clip as ffmpeg
			// decodes it and the still as the browser decodes the JPEG, so a rendered frame differs by about
			// one level more than the ffmpeg-only figure below. With the mask: 0 outside the face region.
			info(
				'Level difference of the clips against their stills, away from the mouth',
				`median ${offsets[Math.floor(offsets.length / 2)].toFixed(2)}, range ${offsets[0].toFixed(2)} to ${offsets[offsets.length - 1].toFixed(2)} 8-bit levels when both are decoded by ffmpeg. In a rendered frame the browser decodes the still itself and the difference is about one level larger (line 006, whole-frame overlay: luma −1.1). The mask keeps this out of the rest of the frame: outside the face region the frame is identical to the still.`,
			);
		}
		if (still.length) {
			warn('Approved clips in which nothing moves', `no difference from the still was measured in: ${sample(still.map((r) => nnn(r.id)), 30)}`);
		}
	}
	// status records that have not reached the manifest yet
	const statusDir = path.join(LIPSYNC, 'status');
	if (fs.existsSync(statusDir)) {
		const stale = fs.readdirSync(statusDir).filter((f) => /^\d{3}\.json$/.test(f)).filter((f) => {
			const id = f.slice(0, 3);
			const inManifest = manifest.lines[id] ?? manifest.lines[String(Number(id))];
			try {
				const st = JSON.parse(fs.readFileSync(path.join(statusDir, f), 'utf8'));
				return !inManifest || (st.generatedAt ?? null) !== (inManifest.generatedAt ?? null);
			} catch {
				return false;
			}
		});
		if (stale.length) {
			warn('Status records newer than the manifest', `${stale.length} record(s) are not in public/lipsync/manifest.json yet (${sample(stale.map((f) => f.slice(0, 3)), 20)}). The edit obeys the manifest: run "python3 tools/production/coverage_report.py", then render again.`);
		} else {
			pass('The manifest is up to date with the status records', `${fs.readdirSync(statusDir).filter((f) => /^\d{3}\.json$/.test(f)).length} status record(s)`);
		}
	}
	const staticLines = rows.filter((r) => r.record?.status === 'ok' && r.record?.method === 'static');
	const notGenerated = (r) => !r.record || r.record.status === 'missing';
	const failed = rows.filter((r) => !notGenerated(r) && r.record.status !== 'ok');
	const review = rows.filter((r) => r.record?.status === 'ok' && r.record?.method !== 'static' && r.record?.approved !== true);
	const none = rows.filter(notGenerated);
	const total = rows.length;
	const detail = `${used.length} of ${total} lines have an approved clip in the edit; ${review.length} generated but not approved; ${failed.length} failed; ${staticLines.length} static by decision; ${none.length} not generated yet`;
	if (used.length === total) {
		pass('Lip-sync coverage is complete', detail);
	} else {
		pending('Lip-sync coverage', `${detail}. Lines without an approved clip show the still, which is not lip-sync.`);
	}
	if (failed.length) {
		warn('Lines whose generation failed', sample(failed.map((r) => `${nnn(r.id)}${r.record.notes ? ` (${String(r.record.notes).slice(0, 90)})` : ''}`), 30));
	}
	if (review.length) {
		warn('Clips waiting for approval (quality review or fail)', sample(review.map((r) => `${nnn(r.id)} (${r.record.quality ?? 'no quality'})`), 30));
	}
	if (edit) {
		const totalFrames = edit.lipsync.reduce((n, l) => n + l.onScreenFrames, 0);
		const usedIds = new Set(used.map((r) => r.id));
		const animated = edit.lipsync.filter((l) => usedIds.has(l.id)).reduce((n, l) => n + l.onScreenFrames, 0);
		info('Speaking frames on screen', `${animated} of ${totalFrames} frames in which the speaker is on screen are animated (${((animated / Math.max(1, totalFrames)) * 100).toFixed(1)} %)`);
		const partly = edit.lipsync.filter((l) => l.onScreenFrames < l.expectedFrames - 1);
		info('Lines partly covered by reaction shots', `${partly.length} lines are spoken partly off screen; their clips resume in sync after the cutaway: ${sample(partly.map((l) => nnn(l.id)), 30)}`);
	}
	const strays = fs.existsSync(LIPSYNC) ? fs.readdirSync(LIPSYNC).filter((f) => /\.mp4$/.test(f)).filter((f) => !/^\d{3}\.mp4$/.test(f) || !used.some((r) => `${nnn(r.id)}.mp4` === f)) : [];
	if (strays.length) {
		info('Files in public/lipsync that the edit does not use', sample(strays, 20));
	}
	const onScreen = new Map((edit?.lipsync ?? []).map((l) => [l.id, l.onScreenFrames]));
	current.extra.push(
		'Per line:\n\n' +
			table(
				['Line', 'Speaker', 'Picture', 'In', 'Out', 'Status', 'Method', 'Quality', 'Clip frames / expected', 'On screen', 'In the edit', 'Overlay region (% of picture)', 'Level offset', 'Fallback / notes'],
				rows.map((r) => {
					const line = timeline.lines[r.id - 1];
					const rec = r.record ?? {};
					return [
						nnn(r.id),
						line.speaker,
						line.image.split('/').pop().replace(/\.jpg$/i, ''),
						tc(line.inMs),
						tc(line.outMs),
						notGenerated(r) ? 'not generated' : rec.status,
						rec.method ?? '',
						rec.quality ?? '',
						`${r.probe?.frames ?? rec.frames ?? '–'} / ${expectedFrames(line)}`,
						onScreen.has(r.id) ? `${onScreen.get(r.id)} fr` : '',
						r.used ? 'clip' : `still (${r.reason})`,
						r.region ? `x ${(r.region[0] * 100).toFixed(0)}–${(r.region[2] * 100).toFixed(0)}, y ${(r.region[1] * 100).toFixed(0)}–${(r.region[3] * 100).toFixed(0)}` : r.used ? 'whole frame' : '',
						Number.isFinite(r.measured?.offset) ? r.measured.offset.toFixed(2) : '',
						[rec.fallback, rec.notes].filter(Boolean).join('; '),
					];
				}),
			),
	);
}

// ── 7. rendered video ────────────────────────────────────────────────────────────────────────
const decodePcm = (file, extra = []) => {
	const r = spawnSync('ffmpeg', ['-v', 'error', ...extra, '-i', file, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], {maxBuffer: 1 << 28});
	if (r.status !== 0 || !r.stdout?.length) {
		return null;
	}
	return new Int16Array(r.stdout.buffer, r.stdout.byteOffset, Math.floor(r.stdout.length / 2));
};
/** 1 ms loudness envelope of 8 kHz PCM. */
const envelope = (pcm) => {
	const out = new Float32Array(Math.floor(pcm.length / 8));
	for (let i = 0; i < out.length; i++) {
		let s = 0;
		for (let k = 0; k < 8; k++) {
			s += Math.abs(pcm[i * 8 + k]);
		}
		out[i] = s;
	}
	return out;
};
/** Offset of `b` against `a` in ms (positive: b is late), searched within ±150 ms. */
const audioOffset = (a, b) => {
	const n = Math.min(a.length, b.length);
	const norm = (x) => {
		let m = 0;
		for (let i = 0; i < n; i++) {
			m += x[i];
		}
		m /= n;
		let e = 0;
		for (let i = 0; i < n; i++) {
			e += (x[i] - m) ** 2;
		}
		return {m, e: Math.sqrt(e)};
	};
	const na = norm(a);
	const nb = norm(b);
	let best = {lag: 0, score: -Infinity};
	for (let lag = -150; lag <= 150; lag++) {
		let s = 0;
		const from = Math.max(0, -lag);
		const to = Math.min(n, n - lag);
		for (let i = from; i < to; i++) {
			s += (a[i] - na.m) * (b[i + lag] - nb.m);
		}
		const score = s / (na.e * nb.e || 1);
		if (score > best.score) {
			best = {lag, score};
		}
	}
	return best;
};

section('7. Reaction clips of the silent characters', 'Overrides layer from docs/SILENT_CLIPS.md: config/silent_overrides.json, prepared by tools/production/prepare_silent.py into public/silent-cache.');
{
	const {rows, manifest, config} = silent;
	const shots = timeline.shots;
	if (!config) {
		fail('Edit map', `${rel(SILENT_CONFIG)} is missing or unreadable`);
	} else {
		const sources = [...new Set(config.segments.map((x) => x.file))];
		const missing = sources.filter((f) => !fs.existsSync(path.join(SILENT_SOURCES, f)));
		expect(missing.length === 0 && sources.length === 8, 'All 8 source clips are present', `${sources.length} files in public/silent-reactions`, missing.length ? `missing: ${missing.join(', ')}` : `${sources.length} distinct source files in the edit map, expected 8`);
	}
	if (!manifest) {
		fail('Prepared segments', `${rel(SILENT_MANIFEST)} is missing: run "npm run prepare". Every silent shot falls back to its still.`);
	} else {
		const fallback = rows.filter((r) => !r.used);
		expect(rows.length === 9 && fallback.length === 0, 'All 9 segments are prepared: exact frame count, 25 fps, no audio stream', rows.map((r) => `${r.segment.id} ${r.probe?.frames ?? '?'}`).join(', '), fallback.length ? `STILL FALLBACK in use for: ${fallback.map((r) => `${r.segment.id} (${r.reason})`).join('; ')}` : `${rows.length} segments in the manifest, expected 9`);
		const odd = rows.filter((r) => r.probe && (r.probe.codec !== 'h264' || r.probe.pixFmt !== 'yuv420p' || Math.abs(r.probe.width / r.probe.height - 16 / 9) > 0.002));
		expect(odd.length === 0, 'Prepared segments are H.264 yuv420p, 16:9', [...new Set(rows.filter((r) => r.probe).map((r) => `${r.probe.width}x${r.probe.height}`))].join(', '), odd.map((r) => `${r.segment.id}: ${r.probe.codec}/${r.probe.pixFmt} ${r.probe.width}x${r.probe.height}`).join('; '));
		if (config) {
			const want = new Map(config.segments.map((x) => [x.id, x]));
			const drift = manifest.segments.filter((m) => {
				const c = want.get(m.id);
				return !c || c.fromFrame !== m.fromFrame || c.toFrame !== m.toFrame || c.file !== m.file || c.srcIn !== m.srcIn || c.srcOut !== m.srcOut;
			});
			expect(drift.length === 0 && manifest.segments.length === config.segments.length, 'Prepared segments match the edit map', `${config.segments.length} segments`, `out of date: ${drift.map((m) => m.id).join(', ') || 'segment count differs'}; run "python3 tools/production/prepare_silent.py"`);
		}
		const segs = [...manifest.segments].sort((x, y) => x.fromFrame - y.fromFrame);
		const overlapping = segs.filter((x, i) => i > 0 && x.fromFrame < segs[i - 1].toFrame).map((x) => x.id);
		expect(overlapping.length === 0, 'Segments do not overlap', `${segs.length} segments between frames ${segs[0]?.fromFrame} and ${segs[segs.length - 1]?.toFrame}`, `overlap at ${overlapping.join(', ')}`);
		const misplaced = [];
		const placed = [];
		for (const x of segs) {
			const whole = shots.find((sh) => sh.fromFrame === x.fromFrame && sh.toFrame === x.toFrame);
			const tail = shots.find((sh) => sh.toFrame === x.toFrame && sh.fromFrame < x.fromFrame);
			if (whole && whole.image === x.stillImage) {
				placed.push(`${x.id} = shot ${shots.indexOf(whole)}`);
			} else if (x.replacesTailOf && tail && tail.image === x.replacesTailOf) {
				placed.push(`${x.id} = last ${x.toFrame - x.fromFrame} frames of shot ${shots.indexOf(tail)}`);
			} else {
				misplaced.push(`${x.id} (${x.fromFrame}–${x.toFrame})`);
			}
		}
		expect(misplaced.length === 0, 'Each segment replaces exactly one shot of that character, or the documented tail of PEN-02', placed.join('; '), `not on shot boundaries: ${misplaced.join(', ')}`);
		const kept = (manifest.keepStill ?? []).map((k) => {
			const sh = shots.find((x) => x.fromFrame === k.fromFrame && x.toFrame === k.toFrame);
			const touched = segs.some((x) => x.fromFrame < k.toFrame && x.toFrame > k.fromFrame);
			return {k, ok: Boolean(sh) && sh.image === k.image && !touched};
		});
		expect(kept.every((x) => x.ok), 'Shots that must stay stills are untouched', kept.map((x) => `${x.k.fromFrame}–${x.k.toFrame} ${x.k.image.split('/').pop()}`).join(', '), kept.filter((x) => !x.ok).map((x) => `${x.k.fromFrame}–${x.k.toFrame}`).join(', '));
		current.extra.push(
			table(
				['Segment', 'Frames', 'Length', 'Movement', 'Source', 'Source seconds', 'Size', 'In the edit'],
				rows.map((r) => [
					r.segment.id,
					`${r.segment.fromFrame}–${r.segment.toFrame - 1}`,
					`${r.segment.toFrame - r.segment.fromFrame} fr`,
					r.segment.motionFrames === r.segment.toFrame - r.segment.fromFrame ? 'whole length' : `${r.segment.motionFrames} fr, then held`,
					r.segment.file,
					`${r.segment.srcIn}–${r.segment.srcOut}`,
					r.probe ? `${r.probe.width}x${r.probe.height}` : '',
					r.used ? 'video, full frame, no camera move' : `STILL FALLBACK (${r.reason})`,
				]),
			),
		);
	}
}

section('8. Rendered video', 'Container, streams, full decode, black frames and audio offset of the MP4.');
{
	let video = FINAL_MP4;
	let from = 0;
	let to = timeline.durationInFrames;
	if (args.video && args.video !== true) {
		video = path.resolve(String(args.video));
		const m = /_f(\d+)-(\d+)\.mp4$/.exec(video);
		if (m) {
			from = Number(m[1]);
			to = Number(m[2]);
		}
		info('Checking a partial render', `${rel(video)}: frames ${from}–${to - 1} of the film`);
	}
	const isFilm = from === 0 && to === timeline.durationInFrames;
	const wantFrames = to - from;
	const wantSeconds = wantFrames / FPS;
	if (!fs.existsSync(video)) {
		pending('Final MP4', `${rel(video)} has not been rendered yet (npm run render)`);
	} else {
		const p = probeVideo(video);
		const full = ffprobe(video);
		if (!p || !full) {
			fail('MP4 is readable', `${rel(video)} cannot be opened by ffprobe`);
		} else {
			const v = full.streams.find((s) => s.codec_type === 'video');
			expect(p.codec === 'h264' && p.pixFmt === 'yuv420p' && ((p.width === 1920 && p.height === 1080) || (p.width === 1280 && p.height === 720)), 'Video is H.264, yuv420p, 1920x1080 or 1280x720', `${p.codec}, ${p.pixFmt}, ${p.width}x${p.height}, sample aspect ${v.sample_aspect_ratio ?? '1:1'}, colour ${v.color_space ?? 'untagged'}`);
			expect(Math.abs(p.fps - FPS) < 1e-6 && v.avg_frame_rate === v.r_frame_rate, '25 fps, constant', `r_frame_rate ${v.r_frame_rate}, avg_frame_rate ${v.avg_frame_rate}`);
			expect(p.frames === wantFrames, 'Frame count', `${p.frames} frames`, `${p.frames} frames, expected ${wantFrames}`);
			expect(Math.abs(p.duration - wantSeconds) <= 0.04, 'Duration is within one frame', `${p.duration.toFixed(3)} s (expected ${wantSeconds.toFixed(3)} s)`);
			if (!p.audio) {
				fail('Audio stream', 'the MP4 has no audio');
			} else {
				const aDur = Number(p.audio.duration);
				expect(p.audio.codec_name === 'aac' && full.streams.filter((s) => s.codec_type === 'audio').length === 1, 'One AAC audio stream', `${p.audio.codec_name}, ${p.audio.sample_rate} Hz, ${p.audio.channels} ch, ${Math.round(Number(p.audio.bit_rate ?? 0) / 1000)} kb/s`);
				expect(Math.abs(aDur - wantSeconds) <= 0.05, 'Audio is not truncated', `${aDur.toFixed(3)} s of audio for ${wantSeconds.toFixed(3)} s of picture`);
			}

			// is the file still what the current edit and lip-sync state would produce?
			try {
				const side = JSON.parse(fs.readFileSync(sidecarOf(video), 'utf8'));
				const plan = renderPlan({timeline, snapshot: snap.snapshot, silent: silent.snapshot, from, to, chunkSize: side.chunkFrames ?? DEFAULT_CHUNK_FRAMES, height: side.height ?? 1080});
				if (side.planKey === plan.key) {
					pass('The MP4 matches the current edit, lip-sync clips and reaction clips', `rendered ${side.renderedAt} with ${side.lipsyncClips.length} lip-sync clip(s) and ${(side.silentSegments ?? []).length} reaction segment(s)`);
				} else {
					(isFilm ? warn : info)('The MP4 is older than the current edit, lip-sync clips or reaction clips', `rendered ${side.renderedAt} with ${side.lipsyncClips.length} clip(s); ${Object.keys(snap.snapshot.clips).length} are approved now. Run "npm run render" again: only the affected chunks are re-rendered.`);
				}
			} catch {
				info('Render record', `${rel(sidecarOf(video))} not found: cannot tell whether the MP4 is current`);
			}

			if (args['no-decode']) {
				info('Full decode, black frames, audio offset', 'skipped (--no-decode)');
			} else {
				const d = spawnSync('ffmpeg', ['-v', 'info', '-nostats', '-xerror', '-i', video, '-map', '0:v:0', '-vf', 'blackdetect=d=0.04:pic_th=0.98:pix_th=0.08', '-f', 'null', '-', '-map', '0:a:0', '-f', 'null', '-'], {encoding: 'utf8', maxBuffer: 1 << 28});
				const log = d.stderr ?? '';
				const decodeErrors = log.split('\n').filter((l) => /error|corrupt|invalid/i.test(l) && !/blackdetect/.test(l));
				expect(d.status === 0 && decodeErrors.length === 0, 'Every frame and all audio decode without errors', 'full decode of video and audio', sample(decodeErrors, 3) || `ffmpeg exit code ${d.status}`);
				const black = [...log.matchAll(/black_start:([\d.]+) black_end:([\d.]+) black_duration:([\d.]+)/g)].map((m) => ({start: Number(m[1]), end: Number(m[2])}));
				const fadeStart = isFilm ? timeline.durationMs / 1000 - 0.7 - 0.04 : Infinity;
				const unexpected = black.filter((b) => b.start < fadeStart);
				expect(unexpected.length === 0, 'No unexpected black frames', black.length ? `black only at ${black.map((b) => `${b.start.toFixed(2)}–${b.end.toFixed(2)} s`).join(', ')} (the final fade)` : 'no black frames in this range', `black at ${unexpected.map((b) => `${b.start.toFixed(2)}–${b.end.toFixed(2)} s`).join(', ')}`);
				if (isFilm) {
					expect(black.some((b) => b.end >= timeline.durationMs / 1000 - 0.05), 'The film ends on black', 'last frame is black after the 0.7 s fade');
				}
				const a = decodePcm(MASTER_WAV, ['-ss', (from / FPS).toFixed(3), '-t', wantSeconds.toFixed(3)]);
				const b = decodePcm(video);
				if (!a || !b) {
					fail('Audio offset against the master', 'audio could not be decoded');
				} else {
					const off = audioOffset(envelope(a), envelope(b));
					expect(Math.abs(off.lag) <= 20 && off.score > 0.9, 'Audio is in sync with the master (and therefore with the cuts)', `offset ${off.lag} ms, envelope correlation ${off.score.toFixed(3)} (limit ±20 ms, half a frame)`);
				}
			}
		}
	}
	const previewRecords = [path.join(OUT, 'previews', 'previews.json'), path.join(OUT, 'previews', 'silent', 'previews.json')].filter((f) => fs.existsSync(f));
	if (previewRecords.length) {
		try {
			const pv = {previews: previewRecords.flatMap((f) => JSON.parse(fs.readFileSync(f, 'utf8')).previews)};
			const rows = pv.previews.map((x) => {
				const f = path.join(ROOT, x.file);
				const pr = fs.existsSync(f) ? probeVideo(f) : null;
				return [x.file, `${x.from}–${x.to - 1}`, pr ? `${pr.frames} / ${x.to - x.from}` : 'missing', pr?.hasAudio ? 'yes' : 'no', x.look];
			});
			const bad = rows.filter((r) => r[2] === 'missing' || r[2].split(' / ')[0] !== r[2].split(' / ')[1] || r[3] !== 'yes');
			expect(bad.length === 0, 'Preview renders are complete and carry sound', `${rows.length} preview(s) in out/previews and out/previews/silent`, sample(bad.map((r) => r[0]), 5));
			current.extra.push('Previews:\n\n' + table(['File', 'Frames of the film', 'Frames in file / expected', 'Audio', 'What to look at'], rows));
		} catch {
			warn('Preview record', 'a previews.json under out/previews cannot be read');
		}
	} else {
		info('Preview renders', 'none yet (npm run preview)');
	}
}

// ── optional: render the review frames ───────────────────────────────────────────────────────
let stillsNote = '';
if (args.stills && edit) {
	const {openProject} = await import('./lib/remotion.mjs');
	const dir = path.join(OUT, 'qa_stills');
	fs.mkdirSync(dir, {recursive: true});
	const project = await openProject({inputProps: {lipsync: snap.snapshot, silent: silent.snapshot}, quiet: true});
	try {
		for (const r of edit.review) {
			await project.renderFrame({frame: r.frame, output: path.join(dir, `f_${String(r.frame).padStart(5, '0')}.jpg`)});
		}
	} finally {
		await project.close();
	}
	stillsNote = `Rendered to ${rel(dir)}/f_<frame>.jpg in this run.`;
}

// ── report ───────────────────────────────────────────────────────────────────────────────────
const all = sections.flatMap((s) => s.rows);
const count = (level) => all.filter((r) => r.level === level).length;
const hard = count('FAIL') + (strict ? count('PENDING') : 0);
const verdict = hard > 0 ? 'FAILED' : count('PENDING') > 0 ? 'PASSED, with work still pending' : count('WARN') > 0 ? 'PASSED, with warnings' : 'PASSED';

const md = [];
md.push('# QA report: Laila Lavan, 1000 subscribers special');
md.push('');
md.push(`Generated by \`npm run validate${process.argv.slice(2).length ? ' -- ' + process.argv.slice(2).join(' ') : ''}\` on ${new Date().toISOString()}.`);
md.push('');
md.push(`**Result: ${verdict}**`);
md.push('');
md.push(table(['Passed', 'Failed', 'Warnings', 'Pending', 'Information'], [[count('PASS'), count('FAIL'), count('WARN'), count('PENDING'), count('INFO')]]));
md.push('');
md.push('FAIL is a hard failure (the command exits with code 1). PENDING is work that is not finished yet, such as lines without an approved lip-sync clip or a final MP4 that has not been rendered; with `--strict` it also counts as a failure.');
const attention = all.filter((r) => ['FAIL', 'WARN', 'PENDING'].includes(r.level));
if (attention.length) {
	md.push('');
	md.push('## Needs attention');
	md.push('');
	md.push(table(['Level', 'Check', 'Detail'], attention.map((r) => [r.level, r.name, r.detail])));
}
for (const s of sections) {
	md.push('');
	md.push(`## ${s.title}`);
	if (s.intro) {
		md.push('');
		md.push(s.intro);
	}
	md.push('');
	md.push(table(['Result', 'Check', 'Detail'], s.rows.map((r) => [r.level, r.name, r.detail])));
	for (const e of s.extra) {
		md.push('');
		md.push(e);
	}
}
if (edit) {
	const replacedNote = (s) => (s.replacedFrames >= s.toFrame - s.fromFrame ? 'Replaced by a reaction clip: full frame, no camera move.' : s.replacedFrames > 0 ? `Last ${s.replacedFrames} frames replaced by a reaction clip (no camera move there).` : '');
	const still = edit.shots.filter((s) => s.staticFraming || s.replacedFrames >= s.toFrame - s.fromFrame);
	md.push('');
	md.push('## Shots that keep a fixed framing');
	md.push('');
	md.push(`${still.length} of ${edit.shots.length} shots do not zoom or push (a slight handheld drift remains, except on locked-off shots and the video call). These are the timeline's \`hold\` shots and the shots that were deliberately locked off.`);
	md.push('');
	md.push(table(['Shot', 'Picture', 'Timeline action', 'Frames', 'From', 'Zoom', 'Direction'], still.map((s) => [s.index, s.image, s.action, `${s.fromFrame}–${s.toFrame - 1}`, tc(s.fromFrame * FRAME_MS), replacedNote(s) ? '1.000x' : `${s.zoomMax.toFixed(3)}x`, replacedNote(s) || s.note])));
	md.push('');
	md.push('## Shots with written direction');
	md.push('');
	md.push(table(['Shot', 'Picture', 'From', 'Zoom range', 'Softest focus', 'Direction'], edit.shots.filter((s) => s.directed).map((s) => [s.index, s.image, tc(s.fromFrame * FRAME_MS), `${s.zoomMin.toFixed(3)}–${s.zoomMax.toFixed(3)}x`, s.blurMax ? `${s.blurMax} px` : '', [replacedNote(s), s.note].filter(Boolean).join(' Direction underneath: ')])));
	md.push('');
	md.push('## Review frames');
	md.push('');
	md.push(`Frames that show every graphic and the strongest camera moments. Render them with \`npm run validate -- --stills\` (or \`npm run still -- <frame>\`) and look at them: right-to-left layout, safe margins and framing cannot be judged by a script. ${stillsNote}`);
	md.push('');
	md.push(table(['Frame', 'Time', 'What to look at'], edit.review.map((r) => [r.frame, tc(r.frame * FRAME_MS), r.what])));
}
md.push('');
writeFileAtomic(QA_REPORT, md.join('\n'));

for (const s of sections) {
	console.log(s.title);
	for (const r of s.rows.filter((x) => x.level !== 'PASS')) {
		console.log(`  ${r.level.padEnd(7)} ${r.name}: ${r.detail}`);
	}
}
console.log(`\n${verdict}: ${count('PASS')} passed, ${count('FAIL')} failed, ${count('WARN')} warnings, ${count('PENDING')} pending  (${((Date.now() - started) / 1000).toFixed(1)} s)`);
console.log(`report: ${rel(QA_REPORT)}`);
process.exit(hard > 0 ? 1 : 0);
