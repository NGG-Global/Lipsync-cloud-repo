// Hebrew SRT from timeline.json `lines[].text` (never from `performance`: no tags, no voice names).
//
// Rules (CLAUDE.md, build rule 6)
//   - lines 146 and 147 are the same greeting spoken together: one cue
//   - a long line is split at punctuation and the line's time is shared in proportion to the
//     length of each part; that internal timing is therefore approximate (word timings do not
//     exist in the source), while every line's own start and end are exact
import fs from 'node:fs';
import {FINAL_SRT, loadTimeline, writeFileAtomic} from './common.mjs';

export const MAX_CUE_CHARS = 76; // two rows of up to 42, with slack for word boundaries
export const MAX_ROW_CHARS = 42;
export const MERGED_LINES = [146, 147];

/** Visible length: combining marks (niqqud) take no room. */
export const visibleLength = (s) => [...s.normalize('NFC')].filter((ch) => !/\p{M}/u.test(ch)).length;

const srtTime = (ms) => {
	const t = Math.max(0, Math.round(ms));
	const h = Math.floor(t / 3600000);
	const m = Math.floor((t % 3600000) / 60000);
	const s = Math.floor((t % 60000) / 1000);
	return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(t % 1000).padStart(3, '0')}`;
};

/** Split after sentence punctuation first, then after commas, keeping the punctuation. */
const splitAt = (text, pattern) =>
	text
		.split(pattern)
		.map((p) => p.trim())
		.filter(Boolean);

const SENTENCE = /(?<=[.!?…]["״”']?)\s+/u;
const CLAUSE = /(?<=[,;:])\s+/u;

/** Break one line of dialogue into parts no longer than MAX_CUE_CHARS where punctuation allows. */
export const splitText = (text) => {
	const clean = text.replace(/\s+/g, ' ').trim();
	if (visibleLength(clean) <= MAX_CUE_CHARS) {
		return [clean];
	}
	// 1. sentences; 2. clauses of sentences that are still too long
	const atoms = splitAt(clean, SENTENCE).flatMap((s) =>
		visibleLength(s) > MAX_CUE_CHARS ? splitAt(s, CLAUSE) : [s],
	);
	// 3. merge neighbours greedily so cues are not needlessly short
	const parts = [];
	for (const atom of atoms) {
		const last = parts[parts.length - 1];
		if (last !== undefined && visibleLength(last) + 1 + visibleLength(atom) <= MAX_CUE_CHARS) {
			parts[parts.length - 1] = `${last} ${atom}`;
		} else {
			parts.push(atom);
		}
	}
	return parts;
};

/** Wrap a cue into at most two balanced rows, preferring a break after punctuation. */
export const wrapRows = (text) => {
	if (visibleLength(text) <= MAX_ROW_CHARS) {
		return [text];
	}
	const words = text.split(' ');
	let best = null;
	for (let i = 1; i < words.length; i++) {
		const a = words.slice(0, i).join(' ');
		const b = words.slice(i).join(' ');
		const la = visibleLength(a);
		const lb = visibleLength(b);
		let cost = Math.abs(la - lb) + Math.max(0, la - MAX_ROW_CHARS) * 6 + Math.max(0, lb - MAX_ROW_CHARS) * 6;
		if (/[,.;:!?…]["״”']?$/u.test(a)) {
			cost -= 6;
		}
		if (!best || cost < best.cost) {
			best = {cost, rows: [a, b]};
		}
	}
	return best ? best.rows : [text];
};

export const buildCues = (timeline = loadTimeline()) => {
	const cues = [];
	const approximate = [];
	const byId = new Map(timeline.lines.map((l) => [l.id, l]));
	for (const line of timeline.lines) {
		if (line.id === MERGED_LINES[1]) {
			continue; // merged into 146
		}
		let {inMs, outMs} = line;
		if (line.id === MERGED_LINES[0]) {
			const other = byId.get(MERGED_LINES[1]);
			inMs = Math.min(inMs, other.inMs);
			outMs = Math.max(outMs, other.outMs);
		}
		const parts = splitText(line.text);
		if (parts.length > 1) {
			approximate.push(line.id);
		}
		const total = parts.reduce((n, p) => n + visibleLength(p), 0);
		let cursor = inMs;
		let done = 0;
		parts.forEach((part, i) => {
			done += visibleLength(part);
			const end = i === parts.length - 1 ? outMs : Math.round(inMs + ((outMs - inMs) * done) / total);
			cues.push({lineId: line.id, part: i + 1, parts: parts.length, startMs: cursor, endMs: end, rows: wrapRows(part)});
			cursor = end;
		});
	}
	return {cues, approximate};
};

export const renderSrt = (cues) =>
	cues
		.map((c, i) => `${i + 1}\n${srtTime(c.startMs)} --> ${srtTime(c.endMs)}\n${c.rows.join('\n')}\n`)
		.join('\n');

/** Write out/Laila_Lavan_1000.srt (UTF-8, no BOM). Returns a summary. */
export const writeSrt = (timeline = loadTimeline()) => {
	const {cues, approximate} = buildCues(timeline);
	writeFileAtomic(FINAL_SRT, renderSrt(cues));
	return {file: FINAL_SRT, cues: cues.length, approximate};
};

/** Make sure the SRT exists and matches the current timeline (cheap: always rewritten if stale). */
export const ensureSrt = (timeline = loadTimeline()) => {
	const {cues, approximate} = buildCues(timeline);
	const text = renderSrt(cues);
	if (!fs.existsSync(FINAL_SRT) || fs.readFileSync(FINAL_SRT, 'utf8') !== text) {
		writeFileAtomic(FINAL_SRT, text);
	}
	return {file: FINAL_SRT, cues: cues.length, approximate};
};

/** Parse an SRT file and report structural problems (used by validate). */
export const checkSrt = (text) => {
	const problems = [];
	const blocks = text.replace(/\r/g, '').trim().split(/\n\n+/);
	let prevEnd = -1;
	const parsed = [];
	blocks.forEach((block, i) => {
		const rows = block.split('\n');
		if (rows[0] !== String(i + 1)) {
			problems.push(`cue ${i + 1}: index is "${rows[0]}"`);
		}
		const m = /^(\d{2}):(\d{2}):(\d{2}),(\d{3}) --> (\d{2}):(\d{2}):(\d{2}),(\d{3})$/.exec(rows[1] ?? '');
		if (!m) {
			problems.push(`cue ${i + 1}: malformed time row "${rows[1]}"`);
			return;
		}
		const n = m.slice(1).map(Number);
		const start = ((n[0] * 60 + n[1]) * 60 + n[2]) * 1000 + n[3];
		const end = ((n[4] * 60 + n[5]) * 60 + n[6]) * 1000 + n[7];
		if (end <= start) {
			problems.push(`cue ${i + 1}: end is not after start`);
		}
		if (start < prevEnd) {
			problems.push(`cue ${i + 1}: overlaps the previous cue`);
		}
		prevEnd = end;
		const body = rows.slice(2);
		if (body.length === 0 || body.some((r) => r.trim() === '')) {
			problems.push(`cue ${i + 1}: empty text`);
		}
		if (body.length > 2) {
			problems.push(`cue ${i + 1}: more than two rows`);
		}
		if (body.some((r) => /\[[^\]]*\]/.test(r))) {
			problems.push(`cue ${i + 1}: contains a bracketed performance tag`);
		}
		parsed.push({start, end, rows: body});
	});
	return {cues: parsed, problems};
};
