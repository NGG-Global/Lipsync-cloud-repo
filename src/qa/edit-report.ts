// Facts about the edit, computed from the same modules the film is rendered from. `npm run
// validate` bundles this file for Node and prints the result in out/QA.md, so the report cannot
// drift away from what is actually on screen. No React, no browser.
import {MAX_PUSH, MAX_TOTAL_ZOOM, cameraAt} from '../camera/rig';
import type {CameraState} from '../camera/rig';
import {SHOT_DIRECTION} from '../direction/camera';
import {
	COMMENT,
	CREDIT_SHOT_INDEX,
	FAZBEAR_COUNTER_FROM,
	FINAL_FADE_SECONDS,
	LOWER_THIRDS,
	NOTE,
	OPENING_TITLE,
	POPPY_SLIDE_FROM,
	POST_CREDITS_FROM,
	RECORDING,
	SIGNAL,
	SMALL_TITLE,
	SUBSCRIBE,
	TEXT,
} from '../direction/graphics';
import {clipSegments} from '../lipsync';
import type {LipsyncSnapshot} from '../lipsync';
import {EMPTY_SILENT, normaliseSegments, silentRanges} from '../silent';
import type {SilentSnapshot} from '../silent';
import {
	DURATION_IN_FRAMES,
	FPS,
	FRAME_MS,
	HEIGHT,
	LINES,
	SHOTS,
	WIDTH,
	imageKey,
	line,
	msToFrame,
	shotIndexAtFrame,
} from '../timeline';

export type EditCheck = {name: string; ok: boolean; detail: string};

export type ShotFacts = {
	index: number;
	image: string;
	action: string;
	fromFrame: number;
	toFrame: number;
	/** Zoom of the picture itself (without the constant handheld overscan). */
	zoomMin: number;
	zoomMax: number;
	/** Largest total magnification including the overscan. */
	magnificationMax: number;
	blurMax: number;
	/** Frame with the softest focus (-1 when the shot is sharp throughout). */
	blurMaxFrame: number;
	/** Frame with the largest zoom. */
	zoomMaxFrame: number;
	/** Smallest distance in px between the visible frame and the edge of the picture. */
	edgeMarginPx: number;
	directed: boolean;
	note: string;
	/** True when the framing does not change during the shot (handheld drift aside). */
	staticFraming: boolean;
};

const round = (n: number, digits = 4) => Number(n.toFixed(digits));

/** Distance from the visible frame to the picture edge: negative means black would show. */
const edgeMargin = (c: CameraState): number => {
	const cx = WIDTH / 2;
	const cy = HEIGHT / 2;
	const rad = (c.rotate * Math.PI) / 180;
	const cos = Math.cos(rad);
	const sin = Math.sin(rad);
	let margin = Infinity;
	for (const [vx, vy] of [
		[0, 0],
		[WIDTH, 0],
		[WIDTH, HEIGHT],
		[0, HEIGHT],
	]) {
		// undo the handheld layer: translate, rotate and scale about the centre of the frame
		const dx = vx - cx - c.x;
		const dy = vy - cy - c.y;
		let px = cx + (cos * dx + sin * dy) / c.overscan;
		let py = cy + (-sin * dx + cos * dy) / c.overscan;
		// undo the zoom layers, outermost first
		for (const l of c.layers) {
			const ox = l.origin.x * WIDTH;
			const oy = l.origin.y * HEIGHT;
			px = ox + (px - ox) / l.scale;
			py = oy + (py - oy) / l.scale;
		}
		margin = Math.min(margin, px, py, WIDTH - px, HEIGHT - py);
	}
	return margin;
};

const shotFacts = (index: number): ShotFacts => {
	const s = SHOTS[index];
	let zoomMin = Infinity;
	let zoomMax = 0;
	let magnificationMax = 0;
	let blurMax = 0;
	let blurMaxFrame = -1;
	let zoomMaxFrame = s.fromFrame;
	let margin = Infinity;
	for (let f = s.fromFrame; f < s.toFrame; f++) {
		const c = cameraAt(index, f);
		const zoom = c.totalZoom / c.overscan;
		zoomMin = Math.min(zoomMin, zoom);
		if (zoom > zoomMax) {
			zoomMax = zoom;
			zoomMaxFrame = f;
		}
		magnificationMax = Math.max(magnificationMax, c.totalZoom);
		if (c.blur > blurMax) {
			blurMax = c.blur;
			blurMaxFrame = f;
		}
		margin = Math.min(margin, edgeMargin(c));
		if (s.action === 'split') {
			// the right half mirrors the drift (src/shots/SplitShot.tsx)
			margin = Math.min(margin, edgeMargin({...c, x: -c.x * 0.8, rotate: -c.rotate}));
		}
	}
	const d = SHOT_DIRECTION[index];
	return {
		index,
		image: imageKey(s.image),
		action: s.action,
		fromFrame: s.fromFrame,
		toFrame: s.toFrame,
		zoomMin: round(zoomMin),
		zoomMax: round(zoomMax),
		magnificationMax: round(magnificationMax),
		blurMax: round(blurMax, 2),
		blurMaxFrame,
		zoomMaxFrame,
		edgeMarginPx: round(margin, 2),
		directed: Boolean(d),
		note: d?.note ?? '',
		staticFraming: zoomMax - zoomMin < 0.0015,
	};
};

const keyAt = (frame: number): string => {
	const i = shotIndexAtFrame(frame);
	return i < 0 ? '(no shot)' : imageKey(SHOTS[i].image);
};

/** True when every frame of [from, to) shows the same picture, optionally a named one. */
const insideOnePicture = (from: number, to: number, key?: string): boolean => {
	const first = keyAt(from);
	if (key && first !== key) {
		return false;
	}
	for (let f = from; f < to; f++) {
		if (keyAt(f) !== first) {
			return false;
		}
	}
	return true;
};

const seconds = (frames: number) => `${(frames / FPS).toFixed(2)} s`;

const collectStrings = (value: unknown, out: string[]): string[] => {
	if (typeof value === 'string') {
		out.push(value);
	} else if (value && typeof value === 'object') {
		for (const v of Object.values(value)) {
			collectStrings(v, out);
		}
	}
	return out;
};

export const editReport = (silent: SilentSnapshot = EMPTY_SILENT) => {
	const reactions = normaliseSegments(silent.segments);
	const blocked = silentRanges({source: silent.source, segments: reactions});
	const shots = SHOTS.map((s, i) => ({
		...shotFacts(i),
		/** Frames of this shot whose picture is replaced by a reaction clip (no camera move there). */
		replacedFrames: blocked.reduce((n, [a, b]) => n + Math.max(0, Math.min(b, s.toFrame) - Math.max(a, s.fromFrame)), 0),
	}));
	const checks: EditCheck[] = [];
	const check = (name: string, ok: boolean, detail: string) => checks.push({name, ok, detail});

	// ── camera ────────────────────────────────────────────────────────────────────────────────
	const zoomMax = Math.max(...shots.map((s) => s.zoomMax));
	const widest = shots.find((s) => s.zoomMax === zoomMax)!;
	check(
		`Total zoom stays within ${MAX_TOTAL_ZOOM}x`,
		zoomMax <= MAX_TOTAL_ZOOM + 1e-6,
		`largest zoom ${zoomMax.toFixed(3)}x in shot ${widest.index} (${widest.image}); ` +
			`with handheld overscan ${Math.max(...shots.map((s) => s.magnificationMax)).toFixed(3)}x`,
	);
	const undirectedPush = shots.filter((s) => s.action === 'push' && !s.directed);
	const pushOver = undirectedPush.filter((s) => s.zoomMax - s.zoomMin > MAX_PUSH + 1e-6);
	check(
		`Default pushes travel at most ${(MAX_PUSH * 100).toFixed(0)} %`,
		pushOver.length === 0,
		pushOver.length === 0
			? `${undirectedPush.length} default pushes checked`
			: `over the limit: shots ${pushOver.map((s) => s.index).join(', ')}`,
	);
	const uncovered = shots.filter((s) => s.edgeMarginPx < 0);
	check(
		'The picture always fills the frame (no black edges from camera movement)',
		uncovered.length === 0,
		uncovered.length === 0
			? `smallest margin ${Math.min(...shots.map((s) => s.edgeMarginPx)).toFixed(1)} px`
			: `picture edge visible in shots ${uncovered.map((s) => s.index).join(', ')}`,
	);
	const softEdges = shots.filter((s) => s.blurMax > 0 && s.edgeMarginPx < s.blurMax * 2);
	check(
		'Defocused shots keep the blurred picture edge outside the frame',
		softEdges.length === 0,
		softEdges.length === 0
			? `${shots.filter((s) => s.blurMax > 0).length} shots use a focus change`
			: `margin too small in shots ${softEdges.map((s) => s.index).join(', ')}`,
	);

	// ── graphics ──────────────────────────────────────────────────────────────────────────────
	check(
		'Small title sits on the first interview shot of line 006',
		insideOnePicture(SMALL_TITLE.from, SMALL_TITLE.to, 'SCP-08_Interview'),
		`frames ${SMALL_TITLE.from}–${SMALL_TITLE.to - 1} (${seconds(SMALL_TITLE.to - SMALL_TITLE.from)})`,
	);
	for (const lt of LOWER_THIRDS) {
		const frames = lt.to - lt.from;
		const key = keyAt(lt.from);
		const l = line(lt.line);
		const firstInterview = LINES.find((x) => imageKey(x.image) === key);
		check(
			`Lower third "${lt.name}"`,
			frames <= 3 * FPS &&
				insideOnePicture(lt.from, lt.to) &&
				/_Interview$/.test(key) &&
				imageKey(l.image) === key &&
				firstInterview?.id === lt.line,
			`${seconds(frames)} at frames ${lt.from}–${lt.to - 1} on ${key}, line ${lt.line}` +
				(firstInterview?.id === lt.line ? ' (first use of this interview picture)' : ` (first use is line ${firstInterview?.id})`),
		);
	}
	check(
		'Poppy statistics appear on the projector during line 043',
		/^SCP-03/.test(keyAt(POPPY_SLIDE_FROM)) &&
			POPPY_SLIDE_FROM >= msToFrame(line(43).inMs) &&
			POPPY_SLIDE_FROM < msToFrame(line(43).outMs),
		`from frame ${POPPY_SLIDE_FROM} on ${keyAt(POPPY_SLIDE_FROM)}`,
	);
	check(
		'"1 מתוך 72" appears only in line 117',
		keyAt(FAZBEAR_COUNTER_FROM) === 'FAZ-02_Presentation' &&
			FAZBEAR_COUNTER_FROM >= msToFrame(line(117).inMs) &&
			FAZBEAR_COUNTER_FROM < msToFrame(line(117).outMs),
		`from frame ${FAZBEAR_COUNTER_FROM} on ${keyAt(FAZBEAR_COUNTER_FROM)}`,
	);
	check(
		'Viewer comment appears in 076, the heart only in 078',
		keyAt(COMMENT.from) === COMMENT.image &&
			COMMENT.from >= msToFrame(line(76).inMs) &&
			COMMENT.from < msToFrame(line(76).outMs) &&
			COMMENT.heartFrom >= msToFrame(line(78).inMs) &&
			COMMENT.heartFrom < msToFrame(line(78).outMs),
		`comment from frame ${COMMENT.from}, heart from frame ${COMMENT.heartFrom}`,
	);
	check(
		"Art's note is shown in line 085",
		keyAt(NOTE.from) === NOTE.image &&
			NOTE.from >= msToFrame(line(85).inMs) &&
			NOTE.from < msToFrame(line(85).outMs),
		`from frame ${NOTE.from} on ${keyAt(NOTE.from)}`,
	);
	const signalGapMs = SIGNAL.from * FRAME_MS - line(87).outMs;
	check(
		'Signal interference starts 115 ms after line 087 and lasts 2 s on Slender Man',
		SIGNAL.to - SIGNAL.from === 2 * FPS &&
			Math.abs(signalGapMs - 115) <= FRAME_MS / 2 &&
			insideOnePicture(SIGNAL.from, SIGNAL.to, SIGNAL.image),
		`frames ${SIGNAL.from}–${SIGNAL.to - 1}; starts ${signalGapMs.toFixed(0)} ms after the line ` +
			`(nearest frame to 115 ms); picture ${keyAt(SIGNAL.from)}`,
	);
	check(
		'Subscribe request sits inside line 112',
		SUBSCRIBE.from >= msToFrame(line(112).inMs) && SUBSCRIBE.to <= msToFrame(line(112).outMs),
		`frames ${SUBSCRIBE.from}–${SUBSCRIBE.to - 1} (${seconds(SUBSCRIBE.to - SUBSCRIBE.from)})`,
	);
	check(
		'Recording indicator is limited to scene 6',
		RECORDING.every((r) => {
			const first = LINES.find((l) => l.outMs > r.from * FRAME_MS);
			const last = [...LINES].reverse().find((l) => l.inMs < r.to * FRAME_MS);
			return r.to > r.from && first?.scene === 6 && last?.scene === 6;
		}),
		RECORDING.map((r) => `frames ${r.from}–${r.to - 1}`).join(', '),
	);
	const credit = SHOTS[CREDIT_SHOT_INDEX];
	check(
		'Closing credit card lasts 2.2 s',
		Boolean(credit) && credit.toFrame - credit.fromFrame === Math.round(2.2 * FPS),
		credit ? `frames ${credit.fromFrame}–${credit.toFrame - 1}: "${TEXT.credit.join(' • ')}"` : 'no credits shot',
	);
	const fadeFrames = Math.round(FINAL_FADE_SECONDS * FPS);
	check(
		'Fade to black only in the last 0.7 s',
		FINAL_FADE_SECONDS === 0.7 && POST_CREDITS_FROM < DURATION_IN_FRAMES - fadeFrames,
		`frames ${DURATION_IN_FRAMES - fadeFrames}–${DURATION_IN_FRAMES - 1}`,
	);
	check(
		'Opening title stays on the first picture',
		insideOnePicture(OPENING_TITLE.from, OPENING_TITLE.to),
		`frames ${OPENING_TITLE.from}–${OPENING_TITLE.to - 1} (${seconds(OPENING_TITLE.to - OPENING_TITLE.from)})`,
	);

	// ── lip-sync plan: where each line's clip would be on screen if every line had one ───────────
	const full: LipsyncSnapshot = {source: 'plan', clips: {}};
	for (const l of LINES) {
		full.clips[String(l.id).padStart(3, '0')] = {
			frames: Math.max(1, Math.ceil((l.outMs - l.inMs) / FRAME_MS - 1e-9)),
		};
	}
	const onScreen = new Map<number, number>();
	let badSegments = 0;
	let insideReaction = 0;
	SHOTS.forEach((shot) => {
		const pictures = shot.action === 'split' && shot.right ? [shot.image, shot.right] : [shot.image];
		for (const picture of pictures) {
			for (const seg of clipSegments(shot, picture, full, blocked)) {
				if (blocked.some(([a, b]) => seg.from < b && seg.to > a)) {
					insideReaction++;
				}
				const first = seg.from + seg.offset;
				const last = seg.to - 1 + seg.offset;
				if (seg.from < shot.fromFrame || seg.to > shot.toFrame || first < 0 || last >= seg.frames) {
					badSegments++;
				}
				onScreen.set(seg.line.id, (onScreen.get(seg.line.id) ?? 0) + seg.to - seg.from);
			}
		}
	});
	check(
		'Lip-sync clips are always read at round(frame − inMs/40), inside the clip and inside the shot',
		badSegments === 0,
		badSegments === 0 ? 'all planned overlay segments are in range' : `${badSegments} segments out of range`,
	);
	const speaking = reactions.filter((r) => r.noLipsync);
	check(
		'No lip-sync is drawn where a reaction clip replaces the picture',
		insideReaction === 0,
		reactions.length === 0
			? 'no reaction clips in use'
			: `${reactions.length} reaction segment(s) checked` +
					(speaking.length ? `; speaker off screen in frames ${speaking.map((r) => `${r.fromFrame}–${r.toFrame - 1}`).join(', ')}` : ''),
	);
	const lipsync = LINES.map((l) => ({
		id: l.id,
		expectedFrames: full.clips[String(l.id).padStart(3, '0')].frames,
		onScreenFrames: onScreen.get(l.id) ?? 0,
	}));

	// ── frames worth looking at (npm run validate -- --stills renders them) ───────────────────────
	const firstShowing = (key: string, fromFrame = 0): number => {
		const s = SHOTS.find((x) => imageKey(x.image) === key && x.toFrame > fromFrame);
		return s ? Math.max(s.fromFrame, fromFrame) : -1;
	};
	const split = SHOTS.find((s) => s.action === 'split');
	const nessie = SHOTS.find((s) => s.image.startsWith('10_Nessie'));
	const review: Array<{frame: number; what: string}> = [
		{frame: Math.round((OPENING_TITLE.from + OPENING_TITLE.to) / 2), what: 'opening title'},
		{frame: LOWER_THIRDS[0].from + 20, what: 'small title and first lower third (006)'},
		...LOWER_THIRDS.slice(1).map((lt) => ({frame: lt.from + 36, what: `lower third "${lt.name}"`})),
		{frame: firstShowing('SCP-03_Presentation') + 40, what: 'milestone slide on the projector'},
		{frame: POPPY_SLIDE_FROM + 45, what: 'Poppy Playtime statistics (043)'},
		{frame: FAZBEAR_COUNTER_FROM - 30, what: 'Fazbear slide before the counter'},
		{frame: FAZBEAR_COUNTER_FROM + 25, what: 'Fazbear slide with "1 of 72" (117)'},
		{frame: COMMENT.from + 30, what: 'viewer comment without the heart (076)'},
		{frame: COMMENT.heartFrom + 20, what: 'viewer comment with the heart (078)'},
		{frame: NOTE.from + 20, what: "Art's note (085)"},
		{frame: SIGNAL.from + 16, what: 'signal interference on Slender Man'},
		...shots
			.filter((s) => s.blurMaxFrame >= 0 && s.replacedFrames === 0)
			.map((s) => ({frame: s.blurMaxFrame, what: `softest focus of shot ${s.index} (${s.image})`})),
		...reactions.flatMap((r) => [
			{frame: r.fromFrame, what: `reaction clip ${r.id}: first frame`},
			{frame: Math.round((r.fromFrame + r.toFrame) / 2), what: `reaction clip ${r.id}: middle`},
			{frame: r.toFrame - 1, what: `reaction clip ${r.id}: last frame`},
		]),
		...(nessie ? [{frame: nessie.fromFrame + 40, what: 'Nessie video-call frame'}] : []),
		{frame: Math.round((SUBSCRIBE.from + SUBSCRIBE.to) / 2), what: 'subscribe request (112)'},
		...(split ? [{frame: Math.round((split.fromFrame + split.toFrame) / 2), what: 'split screen 146/147 with recording indicator'}] : []),
		...(credit ? [{frame: Math.round((credit.fromFrame + credit.toFrame) / 2), what: 'closing credit'}] : []),
		{frame: POST_CREDITS_FROM + 50, what: 'post-credits scene'},
		{frame: DURATION_IN_FRAMES - Math.round(fadeFrames / 2), what: 'final fade, half way'},
		{frame: DURATION_IN_FRAMES - 1, what: 'last frame (black)'},
		{frame: widest.zoomMaxFrame, what: `tightest framing of the film (shot ${widest.index}, ${widest.image})`},
	].filter((r) => r.frame >= 0 && r.frame < DURATION_IN_FRAMES);

	// ── wording ───────────────────────────────────────────────────────────────────────────────
	const texts = [...new Set([...collectStrings(TEXT, []), ...LOWER_THIRDS.map((lt) => lt.name)])];

	return {
		fps: FPS,
		durationInFrames: DURATION_IN_FRAMES,
		limits: {maxTotalZoom: MAX_TOTAL_ZOOM, maxPush: MAX_PUSH},
		shots,
		checks,
		lipsync,
		texts,
		review: review.sort((x, y) => x.frame - y.frame),
		reactions,
	};
};

export type EditReport = ReturnType<typeof editReport>;
