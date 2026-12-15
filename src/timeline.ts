// Typed access to timeline.json (imported at build time; it is the source of truth for timing).
import raw from '../timeline.json';

export type ShotAction = 'hold' | 'push' | 'split' | 'credits';

export type Line = {
	id: number;
	scene: number;
	speaker: string;
	inMs: number;
	outMs: number;
	image: string;
	text: string;
	performance: string;
};

export type Shot = {
	at: number;
	end: number;
	fromFrame: number;
	toFrame: number;
	image: string;
	action: ShotAction;
	right?: string;
};

export const FPS = raw.fps;
export const FRAME_MS = 1000 / FPS;
export const DURATION_IN_FRAMES = raw.durationInFrames;
export const WIDTH = 1920;
export const HEIGHT = 1080;

export const LINES = raw.lines as Line[];
export const SHOTS = raw.shots as Shot[];

const LINE_BY_ID = new Map(LINES.map((l) => [l.id, l]));

export const line = (id: number): Line => {
	const l = LINE_BY_ID.get(id);
	if (!l) {
		throw new Error(`timeline.json has no line ${id}`);
	}
	return l;
};

/** Composition frame that is on screen at an absolute time. */
export const msToFrame = (ms: number): number => Math.round(ms / FRAME_MS);

/** Composition frame for a moment inside a dialogue line (seconds measured from the line's inMs). */
export const beat = (lineId: number, secondsIntoLine = 0): number =>
	msToFrame(line(lineId).inMs + secondsIntoLine * 1000);

/** File name without folder and extension: "01_SCP_Instructor/SCP-08_Interview.jpg" -> "SCP-08_Interview". */
export const imageKey = (image: string): string =>
	image.split('/').pop()!.replace(/\.jpg$/i, '');

/** Character folder of an image path: "10_Nessie". */
export const imageFolder = (image: string): string => image.split('/')[0];

/** Index of the shot that is on screen at a composition frame. */
export const shotIndexAtFrame = (frame: number): number =>
	SHOTS.findIndex((s) => frame >= s.fromFrame && frame < s.toFrame);

/** First shot that shows the given image while the given line is spoken. */
export const shotIndexFor = (lineId: number, key: string): number => {
	const l = line(lineId);
	const idx = SHOTS.findIndex(
		(s) => imageKey(s.image) === key && s.at < l.outMs && s.end > l.inMs,
	);
	if (idx < 0) {
		throw new Error(`No shot shows ${key} during line ${lineId}`);
	}
	return idx;
};
