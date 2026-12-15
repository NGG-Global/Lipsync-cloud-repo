// Camera maths. Pure functions of (shot index, composition frame): no state, no randomness, so
// every frame renders identically no matter the order or the machine.
import {Easing, interpolate} from 'remotion';
import {RESTRAINED_SCENES, SHOT_DIRECTION} from '../direction/camera';
import type {Punch, ShotDirection} from '../direction/camera';
import {framingFor} from '../direction/framing';
import type {Point} from '../direction/framing';
import {HEIGHT, LINES, SHOTS, imageKey} from '../timeline';

/** Sources are 1536 px wide and already scaled 1.25x: keep the total zoom modest to stay sharp. */
export const MAX_TOTAL_ZOOM = 1.2;
/** A push never exceeds +3 % (CLAUDE.md, build rule 4). */
export const MAX_PUSH = 0.03;

const BASE_OVERSCAN = 1.012;
const HANDHELD_PX = 2.4;
const TAU = Math.PI * 2;

export type ScaleLayer = {scale: number; origin: Point};

export type CameraState = {
	/** Handheld layer (outermost): translation in px, rotation in degrees, constant overscan. */
	x: number;
	y: number;
	rotate: number;
	overscan: number;
	/** Blur in px (focus moves). */
	blur: number;
	/** Nested zoom layers, outermost first: resting frame, running move, then punch-ins. */
	layers: ScaleLayer[];
	totalZoom: number;
};

type Take = {
	from: number;
	to: number;
	direction: ShotDirection | undefined;
	action: 'hold' | 'push' | 'split' | 'credits';
	imageKey: string;
	overscan: number;
	scene: number;
};

const sceneOfShot = (shotIndex: number): number => {
	const s = SHOTS[shotIndex];
	const overlapping = LINES.find((l) => l.inMs < s.end && l.outMs > s.at);
	if (overlapping) {
		return overlapping.scene;
	}
	const before = [...LINES].reverse().find((l) => l.outMs <= s.at);
	return before ? before.scene : 1;
};

const maxBlurOf = (d: ShotDirection | undefined): number =>
	Math.max(
		0,
		...(d?.focus ?? []).map((k) => k.blur),
		...(d?.punches ?? []).map((p) => p.focusHunt ?? 0),
	);

const maxJoltOf = (d: ShotDirection | undefined): number =>
	Math.max(0, ...(d?.jolts ?? []).map((j) => j.amp));

const buildTakes = (): Take[] => {
	// 1. validate the direction file against the timeline
	for (const [idx, d] of Object.entries(SHOT_DIRECTION)) {
		const shot = SHOTS[Number(idx)];
		if (!shot || imageKey(shot.image) !== d.image) {
			throw new Error(
				`src/direction/camera.ts: entry ${idx} was written for ${d.image} but shot ${idx} shows ${
					shot ? imageKey(shot.image) : 'nothing'
				}`,
			);
		}
	}

	// 2. group shots into takes: consecutive shots with the same image, or a shared take label
	const groups: number[][] = [];
	const labelled = new Map<string, number[]>();
	SHOTS.forEach((shot, i) => {
		const label = SHOT_DIRECTION[i]?.take;
		if (label) {
			const g = labelled.get(label) ?? [];
			if (g.length === 0) {
				labelled.set(label, g);
				groups.push(g);
			}
			g.push(i);
			return;
		}
		const prev = groups[groups.length - 1];
		const prevIndex = prev?.[prev.length - 1];
		if (
			prev &&
			prevIndex === i - 1 &&
			!SHOT_DIRECTION[prevIndex]?.take &&
			SHOTS[prevIndex].image === shot.image &&
			!SHOT_DIRECTION[i]
		) {
			prev.push(i);
			return;
		}
		groups.push([i]);
	});

	const takes: Take[] = new Array(SHOTS.length);
	for (const g of groups) {
		const first = g[0];
		const members = g.map((i) => SHOT_DIRECTION[i]);
		const overscan =
			BASE_OVERSCAN +
			(Math.max(...members.map(maxJoltOf)) * 1.3) / (HEIGHT / 2) +
			(Math.max(...members.map(maxBlurOf)) * 2.6) / (HEIGHT / 2);
		for (const i of g) {
			takes[i] = {
				from: SHOTS[first].fromFrame,
				to: SHOTS[g[g.length - 1]].toFrame,
				// the first shot of a take defines its move; later shots may add their own punches
				direction: SHOT_DIRECTION[i] ?? undefined,
				action: SHOTS[first].action,
				imageKey: imageKey(SHOTS[first].image),
				overscan,
				scene: sceneOfShot(first),
			};
			if (!takes[i].direction?.move && SHOT_DIRECTION[first]?.move) {
				takes[i] = {
					...takes[i],
					direction: {...(SHOT_DIRECTION[i] ?? SHOT_DIRECTION[first]), move: SHOT_DIRECTION[first].move},
				};
			}
		}
	}
	return takes;
};

const TAKES = buildTakes();

const EASE = {
	soft: Easing.inOut(Easing.sin),
	out: Easing.out(Easing.cubic),
	linear: Easing.linear,
};

/** Default push amount: longer shots travel further, never beyond MAX_PUSH. */
const defaultPush = (frames: number, restrained: boolean): number => {
	const amount = Math.min(MAX_PUSH, Math.max(0.012, 0.01 + frames * 0.00008));
	return restrained ? Math.min(0.02, amount * 0.66) : amount;
};

const punchScale = (p: Punch, frame: number): number => {
	const frames = p.frames ?? 5;
	if (frame <= p.at) {
		return 1;
	}
	const t = Math.min(1, (frame - p.at) / frames);
	if ((p.kind ?? 'snap') === 'adjust') {
		return 1 + p.add * Easing.inOut(Easing.quad)(t);
	}
	// snap zoom: fast, with a slight overshoot that settles over the next few frames
	const settle = Math.min(1, Math.max(0, (frame - p.at - frames) / 6));
	const overshoot = 0.12 * p.add * (1 - Easing.out(Easing.quad)(settle));
	return 1 + p.add * Easing.out(Easing.cubic)(t) + (t >= 1 ? overshoot : overshoot * t);
};

const punchBlur = (p: Punch, frame: number): number => {
	if (!p.focusHunt) {
		return 0;
	}
	const span = (p.frames ?? 5) + 9;
	const t = (frame - p.at) / span;
	if (t <= 0 || t >= 1) {
		return 0;
	}
	return p.focusHunt * Math.sin(Math.PI * t) ** 1.5;
};

const focusBlur = (d: ShotDirection | undefined, frame: number): number => {
	const keys = d?.focus;
	if (!keys || keys.length === 0) {
		return 0;
	}
	if (keys.length === 1) {
		return keys[0].blur;
	}
	return interpolate(
		frame,
		keys.map((k) => k.at),
		keys.map((k) => k.blur),
		{extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.inOut(Easing.quad)},
	);
};

/** Slow, low-frequency drift: a shoulder-mounted camera that is being held still. */
const handheld = (frame: number, amount: number) => {
	const f = frame;
	const x =
		0.6 * Math.sin((TAU * f) / 97 + 1.3) +
		0.4 * Math.sin((TAU * f) / 211 + 0.4) +
		0.15 * Math.sin((TAU * f) / 41 + 2.1);
	const y =
		0.6 * Math.sin((TAU * f) / 113 + 0.2) +
		0.4 * Math.sin((TAU * f) / 263 + 1.9) +
		0.12 * Math.sin((TAU * f) / 47 + 0.7);
	const r = 0.7 * Math.sin((TAU * f) / 173 + 0.9) + 0.3 * Math.sin((TAU * f) / 307 + 2.2);
	return {
		x: x * HANDHELD_PX * amount,
		y: y * HANDHELD_PX * 0.75 * amount,
		rotate: r * 0.045 * amount,
	};
};

const jolt = (d: ShotDirection | undefined, frame: number) => {
	let x = 0;
	let y = 0;
	let rotate = 0;
	for (const j of d?.jolts ?? []) {
		const frames = j.frames ?? 12;
		const t = frame - j.at;
		if (t < 0 || t > frames) {
			continue;
		}
		const decay = Math.exp(-t / (frames / 3.2)) * (1 - t / frames);
		x += j.amp * 0.55 * decay * Math.sin((TAU * t) / 7 + 0.6);
		y += j.amp * decay * Math.cos((TAU * t) / 6);
		rotate += 0.12 * (j.amp / 6) * decay * Math.sin((TAU * t) / 8);
	}
	return {x, y, rotate};
};

export const cameraAt = (shotIndex: number, frame: number): CameraState => {
	const take = TAKES[shotIndex];
	const d = take.direction;
	const framing = framingFor(take.imageKey);
	const restrained = RESTRAINED_SCENES.has(take.scene);

	// resting frame
	const base = framing.base ?? 1;
	const layers: ScaleLayer[] = [{scale: base, origin: framing.anchor ?? framing.face}];

	// running move over the whole take
	const length = Math.max(1, take.to - take.from - 1);
	const progress = Math.min(1, Math.max(0, (frame - take.from) / length));
	let move = 1;
	let moveOrigin = framing.face;
	if (d?.move) {
		move = d.move.from + (d.move.to - d.move.from) * EASE[d.move.ease ?? 'soft'](progress);
		moveOrigin = d.move.focal ?? framing.face;
	} else if (take.action === 'push' || take.action === 'credits') {
		move = 1 + defaultPush(take.to - take.from, restrained) * EASE.soft(progress);
	}
	if (framing.webcam) {
		// a webcam does not zoom: keep only a trace of movement (the subject leaning in)
		move = 1 + (move - 1) * 0.5;
	}
	layers.push({scale: move, origin: moveOrigin});

	// punch-ins and zoom adjustments
	let blur = focusBlur(d, frame);
	for (const p of d?.punches ?? []) {
		layers.push({scale: punchScale(p, frame), origin: p.focal ?? framing.face});
		blur = Math.max(blur, punchBlur(p, frame));
	}

	// keep the total zoom modest
	let totalZoom = layers.reduce((acc, l) => acc * l.scale, 1);
	if (totalZoom > MAX_TOTAL_ZOOM) {
		const last = layers[layers.length - 1];
		last.scale *= MAX_TOTAL_ZOOM / totalZoom;
		totalZoom = MAX_TOTAL_ZOOM;
	}

	// handheld drift
	let amount = d?.handheld ?? 1;
	if (d?.handheld === undefined) {
		if (framing.webcam) {
			amount = 0;
		} else if (framing.interview) {
			amount = 0.3;
		} else if (restrained) {
			amount = 0.55;
		}
	}
	const h = handheld(frame, amount);
	const j = jolt(d, frame);

	return {
		x: h.x + j.x,
		y: h.y + j.y,
		rotate: h.rotate + j.rotate,
		overscan: take.overscan,
		blur,
		layers,
		totalZoom: totalZoom * take.overscan,
	};
};

/** Summary used by the QA report: largest zoom reached anywhere in the film. */
export const maxZoomOfShot = (shotIndex: number): number => {
	const s = SHOTS[shotIndex];
	let max = 0;
	for (let f = s.fromFrame; f < s.toFrame; f++) {
		max = Math.max(max, cameraAt(shotIndex, f).totalZoom);
	}
	return max;
};
