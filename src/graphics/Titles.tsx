// Screen-space graphics: titles, lower thirds, subscribe request, recording indicator, credit.
// All Hebrew is set right-to-left in the bundled Heebo face, inside 6 % safe margins.
import React from 'react';
import {AbsoluteFill, Easing, interpolate, useCurrentFrame} from 'remotion';
import {FINAL_FADE_SECONDS, TEXT} from '../direction/graphics';
import {Heb, SAFE_X, SAFE_Y, rtl} from '../lib/hebrew';
import {DURATION_IN_FRAMES, FPS} from '../timeline';

export const INK = '#F5F2EA';
export const ACCENT = '#E2B13C';
const SLAB = 'rgba(14, 16, 20, 0.84)';

const clamp = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'} as const;

/** 0 → 1 over `inFrames` at the start and 1 → 0 over `outFrames` at the end of a window. */
export const envelope = (
	local: number,
	duration: number,
	inFrames: number,
	outFrames: number,
): number =>
	Math.min(
		interpolate(local, [0, inFrames], [0, 1], {...clamp, easing: Easing.out(Easing.cubic)}),
		interpolate(local, [duration - outFrames, duration], [1, 0], {
			...clamp,
			easing: Easing.in(Easing.cubic),
		}),
	);

const Dot: React.FC = () => (
	<span style={{color: ACCENT, margin: '0 0.42em', fontWeight: 700}}>•</span>
);

/** Opening title, supered over the first line: the film opens straight into the meeting. */
export const OpeningTitle: React.FC<{duration: number}> = ({duration}) => {
	const f = useCurrentFrame();
	const o = envelope(f, duration, 12, 10);
	const rise = interpolate(f, [0, 14], [14, 0], {...clamp, easing: Easing.out(Easing.cubic)});
	const line2 = interpolate(f, [8, 22], [0, 1], {...clamp, easing: Easing.out(Easing.cubic)});
	return (
		<AbsoluteFill style={{opacity: o}}>
			<AbsoluteFill
				style={{
					background:
						'radial-gradient(ellipse 62% 58% at 84% 78%, rgba(0,0,0,0.62) 0%, rgba(0,0,0,0.34) 45%, rgba(0,0,0,0) 78%)',
				}}
			/>
			<div
				style={{
					...rtl,
					position: 'absolute',
					right: SAFE_X,
					bottom: SAFE_Y + 62,
					textAlign: 'right',
					color: INK,
					transform: `translateY(${rise}px)`,
					textShadow: '0 2px 18px rgba(0,0,0,0.55)',
				}}
			>
				<div style={{fontSize: 118, fontWeight: 800, lineHeight: 1.02, letterSpacing: '-0.01em'}}>
					{TEXT.channel}
				</div>
				<div
					style={{
						height: 5,
						width: interpolate(f, [6, 22], [0, 300], {...clamp, easing: Easing.out(Easing.cubic)}),
						background: ACCENT,
						margin: '16px 0 16px auto',
					}}
				/>
				<div style={{fontSize: 47, fontWeight: 500, lineHeight: 1.2, opacity: line2}}>
					{TEXT.filmTitle}
				</div>
			</div>
		</AbsoluteFill>
	);
};

/** Small slate at the first interview (006): "ישיבת צוות • ספיישל אלף". */
export const SmallTitle: React.FC<{duration: number}> = ({duration}) => {
	const f = useCurrentFrame();
	const o = envelope(f, duration, 9, 9);
	const slide = interpolate(f, [0, 10], [18, 0], {...clamp, easing: Easing.out(Easing.cubic)});
	return (
		<div
			style={{
				...rtl,
				position: 'absolute',
				right: SAFE_X,
				top: SAFE_Y + 6,
				opacity: o,
				transform: `translateX(${slide}px)`,
				display: 'flex',
				alignItems: 'center',
				background: SLAB,
				color: INK,
				padding: '11px 24px 12px 26px',
				borderRight: `5px solid ${ACCENT}`,
				fontSize: 34,
				fontWeight: 500,
				lineHeight: 1.25,
				whiteSpace: 'nowrap',
			}}
		>
			<Heb>{TEXT.smallTitle[0]}</Heb>
			<Dot />
			<Heb>{TEXT.smallTitle[1]}</Heb>
		</div>
	);
};

/** Interview identification, bottom right, at most 3 s. */
export const LowerThird: React.FC<{name: string; duration: number}> = ({name, duration}) => {
	const f = useCurrentFrame();
	const wipe = interpolate(f, [0, 9], [100, 0], {...clamp, easing: Easing.out(Easing.cubic)});
	const out = interpolate(f, [duration - 8, duration], [1, 0], {
		...clamp,
		easing: Easing.in(Easing.quad),
	});
	const text = interpolate(f, [5, 13], [0, 1], clamp);
	return (
		<div
			style={{
				...rtl,
				position: 'absolute',
				right: SAFE_X,
				bottom: SAFE_Y + 44,
				opacity: out,
				clipPath: `inset(0 0 0 ${wipe}%)`,
				background: SLAB,
				color: INK,
				borderRight: `7px solid ${ACCENT}`,
				padding: '14px 34px 16px 40px',
				fontSize: 56,
				fontWeight: 700,
				lineHeight: 1.2,
				whiteSpace: 'nowrap',
			}}
		>
			<span style={{opacity: text}}>{name}</span>
		</div>
	);
};

/** 112: short subscribe request while the instructor reads it out. */
export const SubscribePrompt: React.FC<{duration: number}> = ({duration}) => {
	const f = useCurrentFrame();
	const o = envelope(f, duration, 9, 9);
	const rise = interpolate(f, [0, 11], [16, 0], {...clamp, easing: Easing.out(Easing.cubic)});
	const press = interpolate(f, [26, 30, 36], [1, 0.94, 1], clamp);
	return (
		<div
			style={{
				...rtl,
				position: 'absolute',
				right: SAFE_X,
				bottom: SAFE_Y + 44,
				opacity: o,
				transform: `translateY(${rise}px)`,
				display: 'flex',
				alignItems: 'center',
				gap: 26,
				background: SLAB,
				color: INK,
				padding: '16px 30px 16px 18px',
				borderRight: `7px solid ${ACCENT}`,
				whiteSpace: 'nowrap',
			}}
		>
			<span style={{fontSize: 44, fontWeight: 700, lineHeight: 1.2}}>{TEXT.subscribe.channel}</span>
			<span
				style={{
					background: '#C8372D',
					color: '#fff',
					fontSize: 34,
					fontWeight: 700,
					lineHeight: 1.2,
					padding: '10px 28px 12px',
					borderRadius: 999,
					transform: `scale(${press})`,
				}}
			>
				{TEXT.subscribe.action}
			</span>
		</div>
	);
};

/** Small recording indicator for the filming attempts in scene 6. The dot breathes slowly (1 Hz). */
export const RecIndicator: React.FC<{duration: number}> = ({duration}) => {
	const f = useCurrentFrame();
	const o = envelope(f, duration, 3, 3);
	const dot = 0.62 + 0.38 * Math.cos((Math.PI * 2 * f) / FPS);
	return (
		<div
			style={{
				position: 'absolute',
				left: SAFE_X,
				top: SAFE_Y + 4,
				opacity: o,
				display: 'flex',
				alignItems: 'center',
				gap: 12,
				direction: 'ltr',
				fontFamily: rtl.fontFamily,
				color: '#fff',
				fontSize: 30,
				fontWeight: 700,
				letterSpacing: '0.08em',
				textShadow: '0 1px 6px rgba(0,0,0,0.7)',
			}}
		>
			<span
				style={{
					width: 18,
					height: 18,
					borderRadius: 9,
					background: '#E5372B',
					opacity: dot,
					boxShadow: '0 0 8px rgba(229,55,43,0.7)',
				}}
			/>
			<span>{TEXT.rec}</span>
		</div>
	);
};

/** Closing credit over the dimmed source (2.2 s `credits` shot). */
export const ClosingCredit: React.FC<{duration: number}> = ({duration}) => {
	const f = useCurrentFrame();
	const dim = interpolate(f, [0, 7], [0, 0.68], {...clamp, easing: Easing.out(Easing.quad)});
	const text = Math.min(
		interpolate(f, [3, 12], [0, 1], {...clamp, easing: Easing.out(Easing.cubic)}),
		interpolate(f, [duration - 4, duration], [1, 0], clamp),
	);
	const rise = interpolate(f, [3, 14], [10, 0], {...clamp, easing: Easing.out(Easing.cubic)});
	return (
		<AbsoluteFill>
			<AbsoluteFill style={{backgroundColor: `rgba(0,0,0,${dim})`}} />
			<AbsoluteFill style={{alignItems: 'center', justifyContent: 'center'}}>
				<div
					style={{
						...rtl,
						opacity: text,
						transform: `translateY(${rise}px)`,
						color: INK,
						fontSize: 70,
						lineHeight: 1.25,
						whiteSpace: 'nowrap',
						textAlign: 'center',
						padding: `0 ${SAFE_X}px`,
					}}
				>
					<Heb style={{fontWeight: 800}}>{TEXT.credit[0]}</Heb>
					<Dot />
					<Heb style={{fontWeight: 500}}>{TEXT.credit[1]}</Heb>
				</div>
			</AbsoluteFill>
		</AbsoluteFill>
	);
};

/** Post-credits scene: a quiet evening vignette, nothing more. */
export const PostCreditsVignette: React.FC = () => (
	<AbsoluteFill
		style={{
			background:
				'radial-gradient(ellipse 78% 78% at 50% 48%, rgba(0,0,0,0) 55%, rgba(0,0,0,0.3) 100%)',
		}}
	/>
);

/** Fade to black only in the last 0.7 s; the final frame is black. */
export const FinalFade: React.FC = () => {
	const f = useCurrentFrame();
	const start = DURATION_IN_FRAMES - FINAL_FADE_SECONDS * FPS;
	const o = interpolate(f, [start, DURATION_IN_FRAMES - 1], [0, 1], {
		...clamp,
		easing: Easing.inOut(Easing.quad),
	});
	if (o <= 0) {
		return null;
	}
	return <AbsoluteFill style={{backgroundColor: '#000', opacity: o}} />;
};
