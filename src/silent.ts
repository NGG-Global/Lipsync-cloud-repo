// Animated reaction clips for the silent characters (docs/SILENT_CLIPS.md): an overrides layer on
// top of the timeline. timeline.json and the 213 shots stay the base; this module only says where a
// prepared video replaces the picture of a shot.
//
// The list comes from public/silent-cache/manifest.json (written by tools/production/
// prepare_silent.py), the same two ways as the lip-sync manifest (src/lipsync.ts):
//   1. the npm scripts read it in Node, check every cache file and pass the usable segments as the
//      `silent` input prop (scripts/lib/silent-snapshot.mjs);
//   2. without that prop (Remotion Studio), it is fetched from the public folder at start-up.
// A segment whose cache file is missing is left out: the planned still stays on screen.
import {createContext, useContext} from 'react';
import {staticFile} from 'remotion';

export type SilentSegment = {
	id: string;
	/** Absolute composition frames, start inclusive, end exclusive. */
	fromFrame: number;
	toFrame: number;
	/** Frames of real movement; after that the last moving frame is held (mode "freeze"). */
	motionFrames: number;
	/** Path under public/, e.g. "silent-cache/jason-nod.mp4": muted, 25 fps, exactly toFrame − fromFrame frames. */
	cache: string;
	/** Picture of the same character, mounted under the video as a fallback. */
	stillImage: string;
	/** True when the clip replaces the picture of a speaking character: no lip-sync may be drawn there. */
	noLipsync?: boolean;
	v?: string;
};

export type SilentSnapshot = {source: string; segments: SilentSegment[]};

export const EMPTY_SILENT: SilentSnapshot = {source: 'none', segments: []};

type ManifestSegment = Partial<SilentSegment> & {frames?: number};

/** Keep well-formed segments only, one per id, in timeline order: applying the list twice changes nothing. */
export const normaliseSegments = (raw: unknown): SilentSegment[] => {
	const seen = new Set<string>();
	const out: SilentSegment[] = [];
	for (const s of Array.isArray(raw) ? (raw as ManifestSegment[]) : []) {
		if (
			!s ||
			typeof s.id !== 'string' ||
			seen.has(s.id) ||
			!Number.isInteger(s.fromFrame) ||
			!Number.isInteger(s.toFrame) ||
			(s.toFrame as number) <= (s.fromFrame as number) ||
			typeof s.cache !== 'string' ||
			typeof s.stillImage !== 'string'
		) {
			continue;
		}
		seen.add(s.id);
		const frames = (s.toFrame as number) - (s.fromFrame as number);
		out.push({
			id: s.id,
			fromFrame: s.fromFrame as number,
			toFrame: s.toFrame as number,
			motionFrames: Math.max(1, Math.min(frames, Number.isInteger(s.motionFrames) ? (s.motionFrames as number) : frames)),
			cache: s.cache,
			stillImage: s.stillImage,
			noLipsync: Boolean(s.noLipsync),
			v: s.v,
		});
	}
	return out.sort((a, b) => a.fromFrame - b.fromFrame);
};

export const resolveSilentInBrowser = async (signal: AbortSignal): Promise<SilentSnapshot> => {
	try {
		const res = await fetch(staticFile('silent-cache/manifest.json'), {cache: 'no-store', signal});
		if (!res.ok) {
			return EMPTY_SILENT;
		}
		const manifest = (await res.json()) as {segments?: unknown};
		const present: SilentSegment[] = [];
		await Promise.all(
			normaliseSegments(manifest.segments).map(async (s) => {
				const head = await fetch(staticFile(s.cache), {method: 'HEAD', cache: 'no-store', signal});
				if (head.ok) {
					present.push(s);
				}
			}),
		);
		return {
			source: 'public/silent-cache/manifest.json (read in the browser)',
			segments: present.sort((a, b) => a.fromFrame - b.fromFrame),
		};
	} catch {
		return EMPTY_SILENT;
	}
};

export const SilentContext = createContext<SilentSnapshot>(EMPTY_SILENT);
export const useSilent = (): SilentSnapshot => useContext(SilentContext);

/** The segment that replaces the picture at a composition frame, if any. */
export const silentSegmentAt = (snapshot: SilentSnapshot, frame: number): SilentSegment | undefined =>
	snapshot.segments.find((s) => frame >= s.fromFrame && frame < s.toFrame);

/** Frame ranges in which the picture is replaced: nothing else may be drawn into the picture there. */
export const silentRanges = (snapshot: SilentSnapshot): Array<[number, number]> =>
	snapshot.segments.map((s) => [s.fromFrame, s.toFrame]);
