// Graphics cues: wording and timing of every on-screen graphic, in one place.
//
// Wording comes from CLAUDE.md (scene table and build rules) and from the dialogue itself; nothing
// here adds a fact, a number or a line that is not said in the film. The `performance` tags and the
// voice names in timeline.json are never shown (the speaker "old taxi driver v2" is the instructor,
// named "מדריך הקרן" on screen).
//
// Frames are composition frames. beat(lineId, seconds) = a moment inside a dialogue line.
import type {Quad} from '../lib/homography';
import {SHOTS, beat, line, msToFrame, shotIndexFor} from '../timeline';

const shotOf = (lineId: number, key: string) => SHOTS[shotIndexFor(lineId, key)];

// ───────────── Wording ─────────────
export const TEXT = {
	channel: 'לילה לבן',
	filmTitle: 'מי באמת הביא את אלף המנויים?',
	smallTitle: ['ישיבת צוות', 'ספיישל אלף'],
	credit: ['לילה לבן', 'תודה לאלף המנויים'],
	milestone: {number: '1,000', label: 'רשומים'}, // line 033: "הגעה לאלף רשומים"
	poppy: {title: 'Poppy Playtime', almost: 'כמעט', views: '8,000', viewsLabel: 'צפיות', videos: '3', videosLabel: 'סרטונים'},
	fazbear: {title: 'שימור לקוחות', counter: {current: '1', of: 'מתוך', total: '72'}},
	comment: ['את הקטע עם הקלרינט', 'היה אפשר לחסוך'],
	note: 'שניכם חופרים',
	nessie: ['נסי', 'מארחת'],
	subscribe: {channel: 'לילה לבן', action: 'הרשמה לערוץ'},
	rec: 'REC',
} as const;

// ───────────── Opening title and the small title at 006 ─────────────
export const OPENING_TITLE = {from: 12, to: 120}; // over line 001, the film opens straight into the meeting
export const SMALL_TITLE = (() => {
	const s = shotOf(6, 'SCP-08_Interview');
	return {from: s.fromFrame + 6, to: s.fromFrame + 6 + 88};
})();

// ───────────── Interview lower thirds: first interview of each character, at most 3 s ─────────────
const LOWER_THIRD_FRAMES = 72; // 2.88 s including the in/out animation
const lowerThird = (lineId: number, key: string, name: string, delay = 10) => {
	const s = shotOf(lineId, key);
	return {name, line: lineId, from: s.fromFrame + delay, to: s.fromFrame + delay + LOWER_THIRD_FRAMES};
};
export const LOWER_THIRDS = [
	lowerThird(6, 'SCP-08_Interview', 'מדריך הקרן', 36), // after the small title has settled
	lowerThird(18, 'KRU-04_Interview', 'פרדי קרוגר'),
	lowerThird(53, 'PEN-04_Interview', 'פניווייז'),
	lowerThird(69, 'JEF-04_Interview', 'ג׳ף הרוצח'),
	lowerThird(79, 'SQUID-04_Interview', 'סקווידוויד'),
	lowerThird(96, 'BIG-03_Interview', 'ביגפוט'),
	lowerThird(136, 'JIG-04_Interview', 'ג׳ון קריימר'),
];

// ───────────── Projector screens (corners measured on the photographs, source pixels) ─────────────
// Order: top-left, top-right, bottom-right, bottom-left of the white projection surface.
export const PROJECTOR_QUADS: Record<string, Quad> = {
	'SCP-03_Presentation': [
		[104.5, 79.2],
		[728.0, 145.8],
		[728.0, 619.5],
		[114.2, 685.6],
	],
	'SCP-03B_Screen': [
		[109.7, 76.0],
		[790.6, 143.8],
		[788.6, 627.4],
		[118.0, 691.3],
	],
	'FAZ-02_Presentation': [
		[405.8, 154.4],
		[840.5, 161.1],
		[837.8, 521.5],
		[411.5, 523.7],
	],
};

/** 043: the instructor clicks to the data slide after "טוב." (pause measured at 0.59–0.88 s). */
export const POPPY_SLIDE_FROM = beat(43, 0.72);
/** 117: "1 מתוך 72" is revealed only when Fazbear says the number. */
export const FAZBEAR_COUNTER_FROM = beat(117, 0.3);

// ───────────── 076–078: the viewer comment (an illustration, not a screenshot) ─────────────
export const COMMENT = {
	image: 'SQUID-03_Phone',
	/** appears as he says "בנאדם בתגובות כתב" */
	from: beat(76, 3.0),
	/** the heart exists only in 078 ("עשיתם לו לב") */
	heartFrom: beat(78, 0.6),
	heartShotFrom: shotOf(78, 'SQUID-03_Phone').fromFrame,
};

// ───────────── 085: Art's note ─────────────
export const NOTE = {
	image: 'SIL-04_Note',
	/** the instructor reads it out after clearing his throat (pause 2.89–3.47 s) */
	from: beat(85, 3.3),
	/** where the pencil line ends: on the note in the photograph, or on the note being handed over in the reaction clip */
	stillAnchor: {x: 1338, y: 752},
	videoAnchor: {x: 1440, y: 846},
};

// ───────────── 087: Slender Man's signal ─────────────
// Starts 115 ms after the end of line 087 and lasts two seconds. The sound is already in the master.
export const SIGNAL = (() => {
	const from = msToFrame(line(87).outMs + 115);
	return {image: 'SIL-01_Seated', from, to: from + 50};
})();

// ───────────── 112: short subscribe request ─────────────
export const SUBSCRIBE = {from: beat(112, 5.6), to: beat(112, 9.2)};

// ───────────── Scene 6: recording indicator during the filming attempts ─────────────
// Take one: from the count-in (145) until "קאט" (149).
// Take two: from "טייק שני" (151) until Fazbear confirms "ההקלטה נעצרה בהצלחה!" (160) — the camera
// keeps rolling through the bickering, which is why the instructor has to say "תפסיק להקליט" (159).
export const RECORDING = [
	{from: shotOf(145, 'SCP-01_Base').fromFrame, to: beat(149, 0.5)},
	{from: beat(151, 0.0), to: beat(160, 1.0)},
];

// ───────────── Closing credit and the end of the film ─────────────
export const CREDIT_SHOT_INDEX = SHOTS.findIndex((s) => s.action === 'credits');
/** Scene 8 (after the credits) starts with the first shot after the credit card. */
export const POST_CREDITS_FROM = SHOTS[CREDIT_SHOT_INDEX].toFrame;
/** Fade to black only in the last 0.7 s of the film. */
export const FINAL_FADE_SECONDS = 0.7;
