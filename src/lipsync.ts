// Lip-sync layer: which clips the edit may use, and where they sit on the timeline.
// Contract: docs/LIPSYNC_CONTRACT.md.
//
// Two ways the list of usable clips reaches the composition, both without code changes:
//   1. The npm scripts (render / preview / still) read public/lipsync/manifest.json in Node, check
//      that every approved clip really exists and decodes, and pass the result as the `lipsync`
//      input prop (scripts/lib/lipsync-snapshot.mjs).
//   2. Without that prop (Remotion Studio, or a plain `npx remotion render`), calculateMetadata
//      below fetches the same manifest from the public folder and checks the files over HTTP.
// A missing manifest or clip simply means "show the still".
import {createContext, useContext} from 'react';
import type React from 'react';
import type {CalculateMetadataFunction} from 'remotion';
import {staticFile} from 'remotion';
import {resolveSilentInBrowser} from './silent';
import type {SilentSnapshot} from './silent';
import {FRAME_MS, LINES} from './timeline';
import type {Line, Shot} from './timeline';

export type LipsyncClip = {
	/** Number of frames in the clip (contract: ceil((outMs - inMs) / 40)). */
	frames: number;
	/** Version token (size + mtime). The render script uses it to invalidate cached chunks. */
	v?: string;
	/**
	 * The part of the picture the clip may replace: [x0, y0, x1, y1] as fractions of the picture.
	 * Outside it the still stays on screen. Absent = the clip covers the whole picture.
	 */
	region?: number[];
};

/**
 * Why a region: a clip is a re-encoded copy of the whole photograph. Outside the mouth it is the
 * same picture, but a little darker (about 1–2 levels after H.264 limited-range decoding) and with
 * compression noise, so a whole-frame overlay makes the image shift slightly whenever a line
 * starts or ends. Showing only the face region, with a soft edge, leaves the rest of the frame
 * bit-identical to the still. (Measured on line 006: see out/QA.md.)
 */
const FEATHER_X = 24 / 1536;
const FEATHER_Y = 24 / 864;
const pct = (n: number) => `${(n * 100).toFixed(3)}%`;

/** CSS mask for a clip region: opaque inside, fading to transparent over 24 source pixels. */
export const regionMask = (region: number[] | undefined): React.CSSProperties => {
	if (!region || region.length !== 4) {
		return {};
	}
	const [x0, y0, x1, y1] = region;
	const ramp = (dir: string, a: number, b: number, feather: number) =>
		`linear-gradient(${dir}, transparent ${pct(a - feather)}, #000 ${pct(a)}, #000 ${pct(b)}, transparent ${pct(b + feather)})`;
	const image = `${ramp('to right', x0, x1, FEATHER_X)}, ${ramp('to bottom', y0, y1, FEATHER_Y)}`;
	return {
		maskImage: image,
		WebkitMaskImage: image,
		maskComposite: 'intersect',
		WebkitMaskComposite: 'source-in',
		maskSize: '100% 100%',
		WebkitMaskSize: '100% 100%',
		maskRepeat: 'no-repeat',
		WebkitMaskRepeat: 'no-repeat',
	};
};

/** Studio fallback: no measurement is available in the browser, so pad the manifest's face box generously. */
const regionFromBbox = (bbox: unknown): number[] | undefined => {
	if (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every((n) => typeof n === 'number' && Number.isFinite(n))) {
		return undefined;
	}
	const [x0, y0, x1, y1] = bbox as number[];
	const pad = 64;
	return [
		Math.max(0, (x0 - pad) / 1536),
		Math.max(0, (y0 - pad) / 864),
		Math.min(1, (x1 + pad) / 1536),
		Math.min(1, (y1 + pad) / 864),
	];
};

export type LipsyncSnapshot = {
	source: string;
	clips: Record<string, LipsyncClip>;
};

export type FilmProps = {
	/** null = not provided: resolve from public/lipsync/manifest.json at start-up. */
	lipsync: LipsyncSnapshot | null;
	/** Reaction clips of the silent characters (src/silent.ts); null = resolve from public/silent-cache/manifest.json. */
	silent: SilentSnapshot | null;
};

export const EMPTY_SNAPSHOT: LipsyncSnapshot = {source: 'none', clips: {}};

export const nnn = (id: number): string => String(id).padStart(3, '0');

type ManifestRecord = {
	id: number;
	status?: string;
	approved?: boolean;
	method?: string | null;
	file?: string | null;
	frames?: number | null;
	expectedFrames?: number | null;
	metrics?: {bbox?: unknown} | null;
};

/** Contract rule 1: status ok + approved (+ an actual clip: method "static" has none). */
export const recordIsUsable = (r: ManifestRecord | undefined): r is ManifestRecord =>
	Boolean(r && r.status === 'ok' && r.approved === true && r.method !== 'static');

const resolveInBrowser = async (signal: AbortSignal): Promise<LipsyncSnapshot> => {
	try {
		const res = await fetch(staticFile('lipsync/manifest.json'), {cache: 'no-store', signal});
		if (!res.ok) {
			return EMPTY_SNAPSHOT;
		}
		const manifest = (await res.json()) as {lines?: Record<string, ManifestRecord>};
		const clips: Record<string, LipsyncClip> = {};
		await Promise.all(
			Object.entries(manifest.lines ?? {}).map(async ([key, rec]) => {
				if (!recordIsUsable(rec)) {
					return;
				}
				const id = nnn(Number(rec.id ?? key));
				const frames = rec.frames ?? rec.expectedFrames;
				if (!frames) {
					return;
				}
				const head = await fetch(staticFile(`lipsync/${id}.mp4`), {
					method: 'HEAD',
					cache: 'no-store',
					signal,
				});
				if (head.ok) {
					clips[id] = {
						frames,
						v: head.headers.get('content-length') ?? undefined,
						region: regionFromBbox(rec.metrics?.bbox),
					};
				}
			}),
		);
		return {source: 'public/lipsync/manifest.json (read in the browser)', clips};
	} catch {
		return EMPTY_SNAPSHOT;
	}
};

export const calculateFilmMetadata: CalculateMetadataFunction<FilmProps> = async ({
	props,
	abortSignal,
}) => {
	if (props.lipsync && props.silent) {
		return {props};
	}
	const [lipsync, silent] = await Promise.all([
		props.lipsync ?? resolveInBrowser(abortSignal),
		props.silent ?? resolveSilentInBrowser(abortSignal),
	]);
	return {props: {...props, lipsync, silent}};
};

export const LipsyncContext = createContext<LipsyncSnapshot>(EMPTY_SNAPSHOT);
export const useLipsync = (): LipsyncSnapshot => useContext(LipsyncContext);

export type ClipSegment = {
	line: Line;
	src: string;
	/** First and one-past-last composition frame on which the clip is shown inside this shot. */
	from: number;
	to: number;
	/** clip frame = composition frame + offset (contract: round(f - inMs / 40)). */
	offset: number;
	frames: number;
	/** See LipsyncClip.region. */
	region?: number[];
};

/**
 * Clips to lay over a picture inside a shot: every line that overlaps the shot, whose own image is
 * the picture on screen (contract rule 2) and that has a usable clip. Because the clip frame is
 * derived from the composition frame, a shot that returns to the speaker after a reaction cutaway
 * resumes mid-clip and never restarts it (rule 3).
 */
export const clipSegments = (
	shot: Shot,
	image: string,
	snapshot: LipsyncSnapshot,
	/** Frame ranges in which the picture is replaced by a reaction clip: no lip-sync there. */
	blocked: Array<[number, number]> = [],
): ClipSegment[] => {
	const out: ClipSegment[] = [];
	for (const l of LINES) {
		if (l.image !== image || l.inMs >= shot.end || l.outMs <= shot.at) {
			continue;
		}
		const id = nnn(l.id);
		const clip = snapshot.clips[id];
		if (!clip) {
			continue;
		}
		const offset = Math.round(-l.inMs / FRAME_MS);
		const from = Math.max(shot.fromFrame, -offset);
		const to = Math.min(shot.toFrame, -offset + clip.frames);
		// cut the visible range around the blocked ranges; the clip's own clock is not affected
		let pieces: Array<[number, number]> = to > from ? [[from, to]] : [];
		for (const [b0, b1] of blocked) {
			pieces = pieces.flatMap(([a0, a1]): Array<[number, number]> => {
				if (b1 <= a0 || b0 >= a1) {
					return [[a0, a1]];
				}
				const kept: Array<[number, number]> = [];
				if (b0 > a0) {
					kept.push([a0, b0]);
				}
				if (b1 < a1) {
					kept.push([b1, a1]);
				}
				return kept;
			});
		}
		for (const [a0, a1] of pieces) {
			out.push({
				line: l,
				src: staticFile(`lipsync/${id}.mp4`),
				from: a0,
				to: a1,
				offset,
				frames: clip.frames,
				region: clip.region,
			});
		}
	}
	return out;
};

/** 2-frame opacity ease at the very start and end of a line (0-based clip frame k of n). */
export const clipOpacity = (k: number, n: number): number =>
	Math.max(0, Math.min(1, (k + 1) / 3, (n - k) / 3));
