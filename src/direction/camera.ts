// Camera direction, shot by shot.
//
// Every shot gets a default from timeline.json:
//   hold  -> a stable frame at the image's resting zoom
//   push  -> a gentle push from the resting zoom to at most +3 %, soft easing
// plus a very small deterministic handheld drift (src/camera/rig.ts).
//
// The entries below are the editorial exceptions: punch-ins, operator zoom adjustments, focus
// moves, awkward holds on silent characters and continuity between shots. They are keyed by the
// shot's index in timeline.json `shots`; `image` repeats the picture the entry was written for and
// the build fails loudly if the two ever disagree, so a note can never silently move to another shot.
//
// Times are written as beat(lineId, secondsIntoLine): the pauses were measured on the dialogue
// segments in public/dialogue (silence detection), not guessed from the text.

import {beat} from '../timeline';
import type {Point} from './framing';

export type Punch = {
	/** Composition frame on which the zoom starts. */
	at: number;
	/** Zoom added on top of the running move, e.g. 0.08 = +8 %. */
	add: number;
	/** Length of the zoom in frames. Default 5. */
	frames?: number;
	/** snap = sudden comedic punch-in; adjust = an operator easing the zoom ring. Default snap. */
	kind?: 'snap' | 'adjust';
	/** Zoom centre (fraction of the source image). Default: the face. */
	focal?: Point;
	/** Peak blur in px while the lens finds focus again after the zoom. */
	focusHunt?: number;
};

export type FocusKey = {at: number; blur: number};

export type Jolt = {at: number; amp: number; frames?: number};

export type ShotDirection = {
	image: string;
	note: string;
	/** Zoom relative to the image's resting zoom. A single number means "hold at this zoom". */
	move?: {from: number; to: number; focal?: Point; ease?: 'soft' | 'out' | 'linear'};
	/** Shots that share a take label share one continuous move, also across reaction cutaways. */
	take?: string;
	/** Multiplier for the handheld drift (0 = locked off). */
	handheld?: number;
	punches?: Punch[];
	/** Blur keyframes in px (linear between keys, held before the first and after the last). */
	focus?: FocusKey[];
	jolts?: Jolt[];
};

const hold = (zoom: number, focal?: Point) => ({from: zoom, to: zoom, focal});

export const SHOT_DIRECTION: Record<number, ShotDirection> = {
	// ───────────── Scene 1 · roll call ─────────────
	5: {
		image: 'SCP-08_Interview',
		note: '006 first interview. Quiet push; a small zoom lands in the pause before "אני פה מיום שלישי".',
		move: {from: 1, to: 1.025},
		punches: [{at: beat(6, 13.75), add: 0.05, frames: 9, kind: 'adjust'}],
	},
	19: {
		image: 'SIL-02_Seated',
		note: '019 Jason answers in silence: tight, locked-off, uncomfortable.',
		move: hold(1.08),
		handheld: 0.4,
	},
	20: {
		image: 'SIL-01_Seated',
		note: '019 Slender Man answers in silence: slow creep on the blank face through the pause.',
		move: {from: 1.03, to: 1.085, ease: 'linear'},
		handheld: 0.4,
	},
	27: {
		image: 'SIL-03_Waving',
		note: '025 Art waves. Punch to the raised hand on "של מי היד הזאת?" with a short focus hunt.',
		move: {from: 1, to: 1.02},
		punches: [
			{at: beat(25, 6.1), add: 0.11, frames: 5, focal: {x: 0.36, y: 0.12}, focusHunt: 2.2},
		],
	},
	32: {
		image: 'BIG-01_Base',
		note: '030 first sight of Bigfoot ("אני לידך"): the camera finds him and settles focus.',
		focus: [
			{at: beat(30, 0) - 1, blur: 3},
			{at: beat(30, 0) + 8, blur: 0},
		],
		jolts: [{at: beat(30, 0) - 1, amp: 4, frames: 9}],
	},
	33: {
		image: 'SCP-04_Deadpan',
		note: '031 the instructor is startled: the operator flinches too.',
		jolts: [{at: beat(31, 0.05), amp: 6, frames: 12}],
		punches: [{at: beat(31, 0.05), add: 0.035, frames: 4}],
	},

	// ───────────── Scene 2 · who brought the thousand ─────────────
	41: {
		image: 'SCP-04_Deadpan',
		note: '039 "לא." Dry and locked off.',
		handheld: 0,
	},
	46: {
		image: 'PEN-02_Outrage',
		note: '044 "סליחה?!" Sudden punch-in.',
		punches: [{at: beat(44, 0.2), add: 0.08, frames: 4}],
	},
	50: {
		image: 'SIL-05_Hand_Raised',
		note: '047 Huggy Wuggy with his hand up: awkward reaction, drifting toward the hand.',
		move: {from: 1.03, to: 1.075, focal: {x: 0.44, y: 0.28}},
	},
	56: {
		image: 'PEN-04_Interview',
		note: '053 interview. Small zoom in the pause before the whispered line.',
		move: {from: 1, to: 1.02},
		punches: [{at: beat(53, 5.5), add: 0.045, frames: 12, kind: 'adjust'}],
	},
	62: {
		image: 'SCP-04_Deadpan',
		note: '059 "...אה." Kept quiet and dry: no movement at all.',
		handheld: 0,
	},

	// ───────────── Scene 3 · feedback ─────────────
	67: {
		image: 'SIL-06_Pastries',
		note: '063 Tails Doll appears at the end of the complaint: static, slightly too close.',
		move: hold(1.05),
		handheld: 0.3,
	},
	78: {
		image: 'SQUID-02_Outrage',
		note: '074 "רֶד מִיסְט?!" Punch-in; the tighter frame also loses part of the extras.',
		punches: [{at: beat(74, 0.12), add: 0.07, frames: 4}],
	},
	80: {
		image: 'SQUID-03_Phone',
		note: '076 Squidward reads the comment.',
		take: 'squid-phone',
		move: {from: 1, to: 1.03},
	},
	82: {
		image: 'SQUID-03_Phone',
		note: '078 back on the phone: stay where the push ended, no reset.',
		move: hold(1.03),
	},
	90: {
		image: 'SIL-04_Note',
		note: '085 Art holds up the note: drift toward the paper.',
		move: {from: 1.01, to: 1.06, focal: {x: 0.62, y: 0.6}},
	},
	93: {
		image: 'SIL-01_Seated',
		note: '087 hold on Slender Man until 088. Slow creep; the signal interference is a graphic.',
		move: {from: 1, to: 1.04, ease: 'linear'},
		handheld: 0.5,
	},
	94: {
		image: 'SCP-04_Deadpan',
		note: '088 "זהו?" Locked off.',
		handheld: 0.2,
	},

	// ───────────── Scene 4 · the participant from abroad ─────────────
	99: {
		image: 'BIG-02_Closeup',
		note: '093 "אפשר לפחות לא בפוקוס?" The operator obliges: the picture goes slightly soft.',
		focus: [
			{at: beat(93, 1.15), blur: 0},
			{at: beat(93, 1.95), blur: 3.2},
		],
	},
	101: {
		image: 'BIG-01_Base',
		note: '095 "כן, תודה רבה." Still soft.',
		focus: [{at: beat(95, 0), blur: 3.2}],
	},
	102: {
		image: 'BIG-03_Interview',
		note:
			'096 interview starts soft, racks to sharp on "ואז דווקא פה", then eases in on the crumbs; ' +
			'small punch on "רואים את הגבינה?".',
		move: {from: 1, to: 1.015},
		focus: [
			{at: beat(96, 5.5), blur: 3.2},
			{at: beat(96, 5.95), blur: 0},
			{at: beat(96, 6.1), blur: 1.1}, // focus overshoot, as on a real rack
			{at: beat(96, 6.35), blur: 0},
		],
		punches: [
			{at: beat(96, 7.2), add: 0.06, frames: 44, kind: 'adjust', focal: {x: 0.5, y: 0.42}},
			{at: beat(96, 12.05), add: 0.05, frames: 5, focal: {x: 0.5, y: 0.42}},
		],
	},
	111: {
		image: 'NES-03_Boat',
		note: '105 Nessie and the boat: keep the boat in frame (zoom centre between boat and head).',
		move: {from: 1, to: 1.012, focal: {x: 0.3, y: 0.5}},
	},

	// ───────────── Scene 5 · team building ─────────────
	121: {
		image: 'FAZ-02_Presentation',
		note: '115 Fazbear presents "שימור לקוחות".',
		move: {from: 1, to: 1.02},
	},
	123: {
		image: 'FAZ-02_Presentation',
		note: '117 "שבעים ושתיים!" Stay at the end of the push, punch toward the slide counter.',
		move: hold(1.02),
		punches: [{at: beat(117, 0.45), add: 0.1, frames: 5, focal: {x: 0.42, y: 0.58}}],
	},
	132: {
		image: 'JIG-02_Speech',
		note: '126 Kramer speaks. Slow, serious push.',
		move: {from: 1, to: 1.025},
	},
	136: {
		image: 'JIG-02_Speech',
		note: '130 continues tighter.',
		move: {from: 1.015, to: 1.04},
	},
	139: {
		image: 'JIG-02_Speech',
		note: '133 ominous build, cut off by the shout.',
		move: {from: 1.025, to: 1.06, ease: 'linear'},
	},
	140: {
		image: 'SCP-07_Cake',
		note: '134 "שוקולד או וניל, ג\'ון?!" Shouted: camera bump and punch-in.',
		jolts: [{at: beat(134, 0.1), amp: 5, frames: 10}],
		punches: [{at: beat(134, 0.1), add: 0.07, frames: 4}],
	},
	141: {
		image: 'JIG-03_Cake',
		note: '135 the sugar flower is saved for this line: zoom adjustment to the plate in the pause.',
		move: {from: 1, to: 1.01},
		punches: [
			{at: beat(135, 0.7), add: 0.085, frames: 13, kind: 'adjust', focal: {x: 0.4, y: 0.7}},
		],
	},
	142: {
		image: 'JIG-04_Interview',
		note: '136 interview. Creeping push through the long pause.',
		move: {from: 1, to: 1.035, ease: 'linear'},
	},

	// ───────────── Scene 6 · take one ─────────────
	144: {
		image: 'PEN-05_Behind_Freddy_Fazbear',
		note: '138 "מאחורי הדוב." Wide and still: the bear fills the frame.',
		handheld: 0.5,
	},
	146: {
		image: 'PEN-05_Behind_Freddy_Fazbear',
		note: '140 the operator goes looking for Pennywise behind the bear.',
		move: {from: 1, to: 1.01},
		punches: [
			{
				at: beat(140, 0.92),
				add: 0.1,
				frames: 10,
				kind: 'adjust',
				focal: {x: 0.36, y: 0.4},
				focusHunt: 1.6,
			},
		],
	},
	150: {
		image: 'SIL-01_Seated',
		note: '143 Slender Man asked to duck: awkward locked-off hold.',
		move: hold(1.04),
		handheld: 0.4,
	},
	151: {
		image: 'SIL-02_Seated',
		note: '143 Jason: punch-in on "עם שלך!".',
		move: hold(1.04),
		punches: [{at: beat(143, 8.8), add: 0.08, frames: 4}],
	},
	152: {
		image: 'SIL-03_Waving',
		note: '143 Art passes the hand around: tight on the wave.',
		move: hold(1.07, {x: 0.4, y: 0.2}),
	},
	156: {
		image: 'PEN-02_Outrage',
		note: '148 "כולכם תצופו!" Zoom on the growl.',
		move: {from: 1, to: 1.02},
		punches: [{at: beat(148, 2.15), add: 0.08, frames: 6}],
	},
	170: {
		image: 'SCP-04_Deadpan',
		note: '162 "מי מכם היה אחראי על הסאונד?" Slow push.',
		move: {from: 1, to: 1.04},
	},
	173: {
		image: 'SCP-04_Deadpan',
		note: '165 "כמה יש לנו?" Stay where the push ended.',
		move: hold(1.04),
	},
	175: {
		image: 'SCP-04_Deadpan',
		note: 'After 166: hold the instructor\'s look through the silence. Tighter and completely still.',
		move: hold(1.12),
		handheld: 0,
	},

	// ───────────── Scene 7 · the greeting (slower, restrained) ─────────────
	183: {
		image: 'BIG-04_Thank_You',
		note: '174 Bigfoot tells the story. One very slow move across 174/176/180, no punch-ins.',
		take: 'bigfoot-story',
		move: {from: 1, to: 1.035, ease: 'linear'},
	},
	185: {image: 'BIG-04_Thank_You', note: '176 same take.', take: 'bigfoot-story'},
	189: {image: 'BIG-04_Thank_You', note: '180 same take: the punchline is not anticipated.', take: 'bigfoot-story'},

	// ───────────── Scene 8 · after the credits ─────────────
	210: {
		image: 'JIG-02_Speech',
		note: '200 John walks in on the call.',
		move: {from: 1.02, to: 1.05},
	},
};

/** Scenes in which movement is deliberately slowed down (CLAUDE.md, lines 172–195). */
export const RESTRAINED_SCENES = new Set([7]);
