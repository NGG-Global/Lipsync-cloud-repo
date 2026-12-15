// Shared helpers for the Node scripts (render, preview, validate, srt, still).
import {spawn, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const PUBLIC = path.join(ROOT, 'public');
export const OUT = path.join(ROOT, 'out');
export const CHARACTERS = path.join(PUBLIC, 'characters');
export const DIALOGUE = path.join(PUBLIC, 'dialogue');
export const LIPSYNC = path.join(PUBLIC, 'lipsync');
export const MASTER_WAV = path.join(PUBLIC, 'audio', 'master.wav');
export const MASTER_MP3 = path.join(PUBLIC, 'Laila_Lavan_1000.mp3');
export const FINAL_MP4 = path.join(OUT, 'Laila_Lavan_1000.mp4');
export const FINAL_SRT = path.join(OUT, 'Laila_Lavan_1000.srt');
export const QA_REPORT = path.join(OUT, 'QA.md');

export const COMPOSITION_ID = 'Laila1000';
export const FPS = 25;
export const FRAME_MS = 1000 / FPS;

/** Characters that never speak (brief, phase 7): they must never get a lip-sync clip. */
export const SILENT_FOLDERS = new Set([
	'11_Slender_Man',
	'12_Jason_Voorhees',
	'13_Art_the_Clown',
	'14_Huggy_Wuggy',
	'15_Tails_Doll',
]);

export const loadTimeline = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'timeline.json'), 'utf8'));

export const nnn = (id) => String(id).padStart(3, '0');
export const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
export const msToFrame = (ms) => Math.round(ms / FRAME_MS);
export const expectedFrames = (line) => Math.max(1, Math.ceil((line.outMs - line.inMs) / FRAME_MS - 1e-9));

export const tc = (ms) => {
	const m = Math.floor(ms / 60000);
	const s = (ms % 60000) / 1000;
	return `${String(m).padStart(2, '0')}:${s.toFixed(3).padStart(6, '0')}`;
};

/** Parse "--key value" / "--key=value" / "--flag" command-line arguments. */
export const parseArgs = (argv = process.argv.slice(2)) => {
	const args = {_: []};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (!a.startsWith('--')) {
			args._.push(a);
			continue;
		}
		const eq = a.indexOf('=');
		if (eq > 0) {
			args[a.slice(2, eq)] = a.slice(eq + 1);
		} else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
			args[a.slice(2)] = argv[++i];
		} else {
			args[a.slice(2)] = true;
		}
	}
	return args;
};

export const intArg = (value, fallback, name) => {
	if (value === undefined || value === true) {
		return fallback;
	}
	const n = Number(value);
	if (!Number.isInteger(n)) {
		throw new Error(`--${name} must be a whole number, got "${value}"`);
	}
	return n;
};

/** Run a command and return {status, stdout, stderr}; never throws on a non-zero exit. */
export const run = (cmd, args, options = {}) => {
	const r = spawnSync(cmd, args, {encoding: 'utf8', maxBuffer: 1 << 28, ...options});
	if (r.error) {
		return {status: -1, stdout: '', stderr: String(r.error.message)};
	}
	return {status: r.status ?? -1, stdout: r.stdout ?? '', stderr: r.stderr ?? ''};
};

/** Run a command, streaming nothing, rejecting with stderr on failure. */
export const exec = (cmd, args, options = {}) =>
	new Promise((resolve, reject) => {
		const child = spawn(cmd, args, {stdio: ['ignore', 'pipe', 'pipe'], ...options});
		let stdout = '';
		let stderr = '';
		child.stdout.on('data', (d) => (stdout += d));
		child.stderr.on('data', (d) => (stderr += d));
		child.on('error', reject);
		child.on('close', (code) =>
			code === 0
				? resolve({stdout, stderr})
				: reject(new Error(`${cmd} exited with code ${code}\n${stderr.trim().split('\n').slice(-12).join('\n')}`)),
		);
	});

export const haveTool = (name) => run(name, ['-version']).status === 0;

/** ffprobe a media file. Returns {format, streams} or null if the file cannot be read. */
export const ffprobe = (file, extra = []) => {
	const r = run('ffprobe', ['-v', 'error', '-show_format', '-show_streams', ...extra, '-of', 'json', file]);
	if (r.status !== 0) {
		return null;
	}
	try {
		return JSON.parse(r.stdout);
	} catch {
		return null;
	}
};

/** Video facts of a file: counted packets (= frames for these clips), size, fps, audio presence. */
export const probeVideo = (file) => {
	const info = ffprobe(file, ['-count_packets']);
	if (!info) {
		return null;
	}
	const v = info.streams.find((s) => s.codec_type === 'video');
	if (!v) {
		return null;
	}
	const [num, den] = String(v.r_frame_rate).split('/').map(Number);
	return {
		frames: Number(v.nb_read_packets ?? v.nb_frames ?? NaN),
		width: v.width,
		height: v.height,
		fps: den ? num / den : NaN,
		codec: v.codec_name,
		pixFmt: v.pix_fmt,
		colorSpace: v.color_space ?? null,
		duration: Number(info.format.duration),
		hasAudio: info.streams.some((s) => s.codec_type === 'audio'),
		audio: info.streams.find((s) => s.codec_type === 'audio') ?? null,
	};
};

export const sha1 = (data) => createHash('sha1').update(data).digest('hex');

export const sha256File = (file) => {
	const h = createHash('sha256');
	const fd = fs.openSync(file, 'r');
	const buf = Buffer.alloc(1 << 20);
	try {
		let n;
		while ((n = fs.readSync(fd, buf, 0, buf.length)) > 0) {
			h.update(buf.subarray(0, n));
		}
	} finally {
		fs.closeSync(fd);
	}
	return h.digest('hex');
};

/** All files under a directory, sorted, as paths relative to the repository root. */
export const listFiles = (dir) => {
	const out = [];
	const walk = (d) => {
		for (const e of fs.readdirSync(d, {withFileTypes: true})) {
			const p = path.join(d, e.name);
			if (e.isDirectory()) {
				walk(p);
			} else if (e.isFile()) {
				out.push(p);
			}
		}
	};
	if (fs.existsSync(dir)) {
		walk(dir);
	}
	return out.sort();
};

export const fileStamp = (file) => {
	try {
		const st = fs.statSync(file);
		return `${st.size}-${Math.round(st.mtimeMs)}`;
	} catch {
		return null;
	}
};

export const writeFileAtomic = (file, data) => {
	fs.mkdirSync(path.dirname(file), {recursive: true});
	const tmp = `${file}.tmp-${process.pid}`;
	fs.writeFileSync(tmp, data);
	fs.renameSync(tmp, file);
};

export const formatDuration = (seconds) => {
	const s = Math.round(seconds);
	return s >= 60 ? `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s` : `${s} s`;
};
