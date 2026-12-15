// Decide which lip-sync clips the edit may use right now (docs/LIPSYNC_CONTRACT.md, rule 1):
// manifest record with status "ok" and approved === true, and a clip file that really exists and
// can be read. The result is passed to the composition as the `lipsync` input prop, so newly
// generated clips are picked up on the next run without touching any code.
//
// Each clip also gets a `region`: the part of the picture the clip is allowed to replace. A clip is
// a re-encoded copy of the whole photograph, so outside the mouth it differs from the still by a
// small level shift and by compression noise. Showing only the face region (with a soft edge) keeps
// the rest of the frame bit-identical to the still, so nothing changes when a clip starts or ends.
// The region is the face box from the manifest (metrics.bbox) joined with the area in which the
// clip is measured to differ from its still.
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {CHARACTERS, LIPSYNC, OUT, expectedFrames, fileStamp, loadTimeline, nnn, probeVideo, rel, writeFileAtomic} from './common.mjs';

/** Measurement grid: the picture scaled down 4x (area average), which also removes codec noise. */
const GRID = {w: 384, h: 216};
const SAMPLE_EVERY = 5; // frames
const CHANGE_THRESHOLD = 6; // levels, after removing the clip's overall level offset
const REGION_VERSION = 3; // bump to invalidate cached measurements

const decodeRgb = (file, filters) => {
	const r = spawnSync(
		'ffmpeg',
		// to RGB first, at full size, with ffmpeg's default conversion: the same pixels Remotion gets
		['-v', 'error', '-i', file, '-vf', [...filters, 'format=rgb24', `scale=${GRID.w}:${GRID.h}:flags=area`].join(','), '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
		{maxBuffer: 1 << 29},
	);
	return r.status === 0 && r.stdout?.length ? r.stdout : null;
};

/**
 * Where does the clip differ from its still, and by how much does it differ everywhere else?
 * @returns {{box: number[] | null, offset: number, frames: number} | null}
 *   box: [x0, y0, x1, y1] in fractions of the picture, null when nothing moves
 *   offset: overall level offset of the clip against the still (clip − still), in 8-bit levels
 */
export const measureClip = (clip, still, cache) => {
	const stamp = `${REGION_VERSION}:${fileStamp(clip)}:${fileStamp(still)}`;
	const key = `region:${rel(clip)}`;
	if (cache[key]?.stamp === stamp) {
		return cache[key].value;
	}
	const size = GRID.w * GRID.h;
	const ref = decodeRgb(still, []);
	const raw = decodeRgb(clip, [`select='not(mod(n,${SAMPLE_EVERY}))'`]);
	let value = null;
	if (ref && raw && ref.length === size * 3 && raw.length >= size * 3) {
		const frames = Math.floor(raw.length / (size * 3));
		const base = new Int16Array(size);
		for (let i = 0; i < size; i++) {
			base[i] = ref[i * 3] + ref[i * 3 + 1] + ref[i * 3 + 2];
		}
		const changed = new Uint8Array(size);
		const diff = new Int16Array(size);
		const hist = new Uint32Array(1531);
		let offsetSum = 0;
		for (let f = 0; f < frames; f++) {
			const o = f * size * 3;
			hist.fill(0);
			for (let i = 0; i < size; i++) {
				const d = raw[o + i * 3] + raw[o + i * 3 + 1] + raw[o + i * 3 + 2] - base[i]; // 3 x level difference
				diff[i] = d;
				hist[d + 765]++;
			}
			let seen = 0;
			let median = 0;
			for (let b = 0; b < hist.length; b++) {
				seen += hist[b];
				if (seen >= size / 2) {
					median = b - 765;
					break;
				}
			}
			let still = 0;
			let stillSum = 0;
			for (let i = 0; i < size; i++) {
				if (Math.abs(diff[i] - median) > CHANGE_THRESHOLD * 3) {
					changed[i] = 1;
				} else {
					still++;
					stillSum += diff[i];
				}
			}
			offsetSum += stillSum / Math.max(1, still) / 3; // mean over the cells that do not move
		}
		// ignore single stray cells, then take the bounding box
		let x0 = GRID.w;
		let y0 = GRID.h;
		let x1 = -1;
		let y1 = -1;
		for (let y = 0; y < GRID.h; y++) {
			for (let x = 0; x < GRID.w; x++) {
				if (!changed[y * GRID.w + x]) {
					continue;
				}
				let neighbours = 0;
				for (let dy = -1; dy <= 1; dy++) {
					for (let dx = -1; dx <= 1; dx++) {
						const xx = x + dx;
						const yy = y + dy;
						if ((dx || dy) && xx >= 0 && yy >= 0 && xx < GRID.w && yy < GRID.h && changed[yy * GRID.w + xx]) {
							neighbours++;
						}
					}
				}
				if (neighbours >= 2) {
					x0 = Math.min(x0, x);
					y0 = Math.min(y0, y);
					x1 = Math.max(x1, x);
					y1 = Math.max(y1, y);
				}
			}
		}
		value = {
			box: x1 < 0 ? null : [x0 / GRID.w, y0 / GRID.h, (x1 + 1) / GRID.w, (y1 + 1) / GRID.h],
			offset: Number((offsetSum / frames).toFixed(2)),
			frames,
		};
	}
	cache[key] = {stamp, value};
	return value;
};

/**
 * The part of the picture a clip may replace: [x0, y0, x1, y1] as fractions of the picture, fully
 * shown inside and feathered outside by the composition. undefined = the whole frame.
 */
export const overlayRegion = (record, probe, measured) => {
	const boxes = [];
	const b = record?.metrics?.bbox;
	if (Array.isArray(b) && b.length === 4 && b.every(Number.isFinite) && b[2] > b[0] && b[3] > b[1]) {
		boxes.push([b[0] / probe.width, b[1] / probe.height, b[2] / probe.width, b[3] / probe.height]);
	}
	if (measured?.box) {
		boxes.push(measured.box);
	}
	if (boxes.length === 0) {
		return undefined;
	}
	// more room when only the measurement is available (it samples every few frames)
	const padPx = boxes.length === 2 ? 16 : 40;
	const px = padPx / probe.width;
	const py = padPx / probe.height;
	const region = [
		Math.max(0, Math.min(...boxes.map((r) => r[0])) - px),
		Math.max(0, Math.min(...boxes.map((r) => r[1])) - py),
		Math.min(1, Math.max(...boxes.map((r) => r[2])) + px),
		Math.min(1, Math.max(...boxes.map((r) => r[3])) + py),
	].map((n) => Number(n.toFixed(4)));
	// a "region" that is most of the frame protects nothing: show the clip whole
	return (region[2] - region[0]) * (region[3] - region[1]) > 0.6 ? undefined : region;
};

const PROBE_CACHE = path.join(OUT, '.cache', 'lipsync-probe.json');

export const readManifest = () => {
	const file = path.join(LIPSYNC, 'manifest.json');
	if (!fs.existsSync(file)) {
		return {exists: false, file, lines: {}};
	}
	try {
		const data = JSON.parse(fs.readFileSync(file, 'utf8'));
		return {exists: true, file, lines: data.lines ?? {}, generatedAt: data.generatedAt ?? null};
	} catch (err) {
		return {exists: true, file, lines: {}, error: `manifest.json is not valid JSON: ${err.message}`};
	}
};

const loadProbeCache = () => {
	try {
		return JSON.parse(fs.readFileSync(PROBE_CACHE, 'utf8'));
	} catch {
		return {};
	}
};

/** ffprobe a clip, cached by size + mtime. */
export const probeClip = (file, cache) => {
	const stamp = fileStamp(file);
	if (!stamp) {
		return null;
	}
	const key = rel(file);
	if (cache[key]?.stamp === stamp) {
		return cache[key].probe;
	}
	const probe = probeVideo(file);
	cache[key] = {stamp, probe};
	return probe;
};

/**
 * @returns {{snapshot: {source: string, clips: Record<string, {frames: number, v: string, region?: number[]}>},
 *            rows: Array<object>, manifest: object}}
 * rows: one entry per dialogue line with the decision and its reason (used by the QA report).
 */
export const lipsyncSnapshot = (timeline = loadTimeline()) => {
	const manifest = readManifest();
	const cache = loadProbeCache();
	const clips = {};
	const rows = [];
	for (const line of timeline.lines) {
		const id = nnn(line.id);
		const rec = manifest.lines[id] ?? manifest.lines[String(line.id)] ?? null;
		const file = path.join(LIPSYNC, `${id}.mp4`);
		const row = {id: line.id, record: rec, file, used: false, reason: ''};
		rows.push(row);
		if (!rec) {
			row.reason = manifest.exists ? 'no manifest record' : 'no manifest yet';
			continue;
		}
		if (rec.status !== 'ok') {
			row.reason = `status ${rec.status}`;
			continue;
		}
		if (rec.method === 'static') {
			row.reason = 'method static (no animation by design)';
			continue;
		}
		if (rec.approved !== true) {
			row.reason = 'not approved';
			continue;
		}
		const probe = probeClip(file, cache);
		row.probe = probe;
		if (!probe) {
			row.reason = fs.existsSync(file) ? 'clip cannot be read' : 'clip file missing';
			continue;
		}
		if (!Number.isFinite(probe.frames) || probe.frames < 1) {
			row.reason = 'clip has no frames';
			continue;
		}
		if (Math.abs(probe.width / probe.height - 16 / 9) > 0.002) {
			row.reason = `clip is ${probe.width}x${probe.height}: cannot be registered on the still`;
			continue;
		}
		row.measured = measureClip(file, path.join(CHARACTERS, line.image), cache);
		const region = overlayRegion(rec, probe, row.measured);
		// never read past the end of the clip, never past the end of the line
		clips[id] = {frames: Math.min(probe.frames, expectedFrames(line)), v: `${fileStamp(file)}${region ? `:${region.join(',')}` : ''}`, ...(region ? {region} : {})};
		row.region = region ?? null;
		row.used = true;
		row.reason = 'approved';
	}
	try {
		writeFileAtomic(PROBE_CACHE, JSON.stringify(cache));
	} catch {
		// the cache is only an optimisation
	}
	const snapshot = {
		source: manifest.exists ? rel(manifest.file) : 'none (public/lipsync/manifest.json not found)',
		clips,
	};
	return {snapshot, rows, manifest};
};

export const describeSnapshot = ({snapshot, manifest}) => {
	const n = Object.keys(snapshot.clips).length;
	if (!manifest.exists) {
		return 'lip-sync: no manifest yet, every shot uses its still';
	}
	if (manifest.error) {
		return `lip-sync: ${manifest.error}; every shot uses its still`;
	}
	return `lip-sync: ${n} approved clip${n === 1 ? '' : 's'} in use (${snapshot.source})`;
};

/** QA only (npm run still -- --force-lipsync): build clip entries straight from files and status records. */
export const forcedSnapshot = (ids, timeline = loadTimeline()) => {
	const cache = loadProbeCache();
	const clips = {};
	for (const idNumber of ids) {
		const line = timeline.lines.find((l) => l.id === idNumber);
		const id = nnn(idNumber);
		const file = path.join(LIPSYNC, `${id}.mp4`);
		const probe = line ? probeClip(file, cache) : null;
		if (!probe) {
			continue;
		}
		let record = null;
		try {
			record = JSON.parse(fs.readFileSync(path.join(LIPSYNC, 'status', `${id}.json`), 'utf8'));
		} catch {
			// no status record: the measured region alone is used
		}
		const region = overlayRegion(record, probe, measureClip(file, path.join(CHARACTERS, line.image), cache));
		clips[id] = {frames: Math.min(probe.frames, expectedFrames(line)), ...(region ? {region} : {})};
	}
	try {
		writeFileAtomic(PROBE_CACHE, JSON.stringify(cache));
	} catch {
		// the cache is only an optimisation
	}
	return {source: 'forced on (--force-lipsync)', clips};
};
