// The chunk plan of the render: which frame ranges exist, and a key per chunk that changes
// whenever something the picture depends on changes. Shared by `npm run render` (to skip chunks
// that are up to date) and `npm run validate` (to tell whether a finished MP4 is still current).
import fs from 'node:fs';
import path from 'node:path';
import {CHARACTERS, FPS, OUT, ROOT, fileStamp, listFiles, nnn, rel, sha1} from './common.mjs';
import {ENCODE} from './remotion.mjs';

export const CHUNKS = path.join(OUT, 'chunks');
export const DEFAULT_CHUNK_FRAMES = 250; // 10 s
export const pad = (n) => String(n).padStart(6, '0');

/** Everything every frame depends on: the edit's source, encoder settings and the pictures. */
export const sourceHash = () => {
	const files = [
		...listFiles(path.join(ROOT, 'src')),
		path.join(ROOT, 'timeline.json'),
		path.join(ROOT, 'package-lock.json'),
		path.join(ROOT, 'scripts', 'lib', 'remotion.mjs'),
	];
	return sha1(
		files.map((f) => `${rel(f)}:${sha1(fs.readFileSync(f))}`).join('\n') +
			JSON.stringify(ENCODE) +
			listFiles(CHARACTERS)
				.map((f) => `${rel(f)}:${fileStamp(f)}`)
				.join('\n'),
	);
};

/** Lip-sync state of the lines spoken inside [a, b): clip in use (frames, file stamp) or still. */
const lipsyncKey = (timeline, snapshot, a, b) => {
	const startMs = (a * 1000) / FPS;
	const endMs = (b * 1000) / FPS;
	return timeline.lines
		.filter((l) => l.inMs < endMs && l.outMs > startMs)
		.map((l) => {
			const clip = snapshot.clips[nnn(l.id)];
			return `${l.id}:${clip ? `${clip.frames}@${clip.v}` : 'still'}`;
		})
		.join(',');
};

/**
 * Chunks on a fixed grid, so partial and full renders share chunk files.
 * @returns {{chunks: Array<{from: number, to: number, file: string, meta: string, key: string}>, key: string}}
 */
/** Reaction clips that replace the picture inside [a, b): id, range and file stamp. */
const silentKey = (silent, a, b) =>
	(silent?.segments ?? [])
		.filter((s) => s.fromFrame < b && s.toFrame > a)
		.map((s) => `${s.id}:${s.fromFrame}-${s.toFrame}:${s.motionFrames}@${s.v}`)
		.join(',');

export const FULL_HEIGHT = 1080;
export const HEIGHTS = [1080, 720];
/** Chunks of a smaller output size live in their own folder and never mix with the 1080p ones. */
export const chunkDir = (height = FULL_HEIGHT) => (height === FULL_HEIGHT ? CHUNKS : path.join(CHUNKS, `${height}p`));

export const renderPlan = ({timeline, snapshot, silent = null, from, to, chunkSize = DEFAULT_CHUNK_FRAMES, height = FULL_HEIGHT}) => {
	const source = sourceHash();
	const dir = chunkDir(height);
	const chunks = [];
	for (let a = Math.floor(from / chunkSize) * chunkSize; a < to; a += chunkSize) {
		const start = Math.max(a, from);
		const end = Math.min(a + chunkSize, to);
		const file = path.join(dir, `chunk_${pad(start)}-${pad(end)}.mp4`);
		chunks.push({
			from: start,
			to: end,
			file,
			meta: file.replace(/\.mp4$/, '.json'),
			key: sha1([source, start, end, lipsyncKey(timeline, snapshot, start, end), silentKey(silent, start, end), ...(height === FULL_HEIGHT ? [] : [`h${height}`])].join('|')),
		});
	}
	return {chunks, key: sha1(chunks.map((c) => c.key).join(','))};
};

export const chunkIsUpToDate = (c) => {
	if (!fs.existsSync(c.file) || !fs.existsSync(c.meta)) {
		return false;
	}
	try {
		const meta = JSON.parse(fs.readFileSync(c.meta, 'utf8'));
		return meta.key === c.key && meta.frames === c.to - c.from && meta.stamp === fileStamp(c.file);
	} catch {
		return false;
	}
};

/** Sidecar written next to a joined MP4: what it was rendered from. */
export const sidecarOf = (output) => output.replace(/\.mp4$/, '.render.json');
