// Reaction clips of the silent characters (docs/SILENT_CLIPS.md): which prepared segments the edit
// may use right now. A segment is used only if its cache file exists, has exactly the frames of its
// range, is 25 fps and carries no audio; otherwise the planned still stays and the QA report says so.
import fs from 'node:fs';
import path from 'node:path';
import {FPS, PUBLIC, ROOT, fileStamp, probeVideo, rel} from './common.mjs';

export const SILENT_MANIFEST = path.join(PUBLIC, 'silent-cache', 'manifest.json');
export const SILENT_CONFIG = path.join(ROOT, 'config', 'silent_overrides.json');
export const SILENT_SOURCES = path.join(PUBLIC, 'silent-reactions');

const readJson = (file) => {
	try {
		return JSON.parse(fs.readFileSync(file, 'utf8'));
	} catch {
		return null;
	}
};

/**
 * @returns {{snapshot: {source: string, segments: object[]}, rows: object[], manifest: object | null, config: object | null}}
 * rows: one entry per manifest segment with the decision and its reason.
 */
export const silentSnapshot = () => {
	const manifest = readJson(SILENT_MANIFEST);
	const config = readJson(SILENT_CONFIG);
	const rows = [];
	const segments = [];
	const seen = new Set();
	for (const s of manifest?.segments ?? []) {
		const file = path.join(PUBLIC, String(s.cache ?? ''));
		const row = {segment: s, file, used: false, reason: '', probe: null};
		rows.push(row);
		const frames = s.toFrame - s.fromFrame;
		if (typeof s.id !== 'string' || seen.has(s.id)) {
			row.reason = 'duplicate or missing id';
			continue;
		}
		seen.add(s.id);
		if (!Number.isInteger(s.fromFrame) || !Number.isInteger(s.toFrame) || frames <= 0) {
			row.reason = 'invalid frame range';
			continue;
		}
		if (!s.cache || !fs.existsSync(file)) {
			row.reason = 'cache file missing';
			continue;
		}
		const probe = probeVideo(file);
		row.probe = probe;
		if (!probe) {
			row.reason = 'cache file cannot be read';
		} else if (probe.frames !== frames) {
			row.reason = `${probe.frames} frames, expected ${frames}`;
		} else if (probe.hasAudio) {
			row.reason = 'cache file has an audio stream';
		} else if (Math.abs(probe.fps - FPS) > 1e-6) {
			row.reason = `${probe.fps} fps`;
		} else if (!fs.existsSync(path.join(PUBLIC, 'characters', String(s.stillImage)))) {
			row.reason = `fallback still ${s.stillImage} is missing`;
		} else {
			row.used = true;
			row.reason = 'ok';
			segments.push({
				id: s.id,
				fromFrame: s.fromFrame,
				toFrame: s.toFrame,
				motionFrames: Number.isInteger(s.motionFrames) ? s.motionFrames : frames,
				cache: s.cache,
				stillImage: s.stillImage,
				noLipsync: Boolean(s.noLipsync),
				v: fileStamp(file),
			});
		}
	}
	segments.sort((a, b) => a.fromFrame - b.fromFrame);
	return {
		snapshot: {source: manifest ? rel(SILENT_MANIFEST) : 'none (public/silent-cache/manifest.json not found)', segments},
		rows,
		manifest,
		config,
	};
};

export const describeSilent = ({snapshot, rows, manifest}) => {
	if (!manifest) {
		return 'silent reactions: no manifest, every silent shot uses its still (run "npm run prepare")';
	}
	const missing = rows.filter((r) => !r.used);
	return `silent reactions: ${snapshot.segments.length} of ${rows.length} segments in use` + (missing.length ? `; STILL FALLBACK for ${missing.map((r) => `${r.segment.id} (${r.reason})`).join(', ')}` : '');
};
