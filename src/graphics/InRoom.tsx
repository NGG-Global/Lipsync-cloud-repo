// Graphics that sit "in the room": they are children of the picture stage, so they follow the
// camera with the photograph. Positions are stage pixels (the 1536x864 source scaled to 1920x1080).
import React from 'react';
import {Easing, interpolate} from 'remotion';
import {COMMENT, NOTE, TEXT} from '../direction/graphics';
import {FONT_HAND, rtl} from '../lib/hebrew';

const clamp = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'} as const;

const pop = (frame: number, from: number, frames = 8): number => {
	const t = interpolate(frame, [from, from + frames], [0, 1], clamp);
	return Easing.out(Easing.back(1.6))(t);
};

/**
 * 076–078: the viewer comment Squidward quotes. Drawn as a comic-style speech bubble rising from
 * the phone, with no avatar, user name, platform chrome, counters or dates: an illustration of
 * what he reads, not a screenshot. The heart is added only in 078 ("עשיתם לו לב").
 */
export const CommentBubble: React.FC<{frame: number}> = ({frame}) => {
	if (frame < COMMENT.from) {
		return null;
	}
	// in 078 the bubble is already there when we cut back; in 076 it pops in
	const inFrom = frame >= COMMENT.heartShotFrom ? COMMENT.heartShotFrom - 100 : COMMENT.from;
	const s = pop(frame, inFrom, 9);
	const heart = frame >= COMMENT.heartFrom ? pop(frame, COMMENT.heartFrom, 9) : 0;
	const W = 530;
	const H = 214;
	return (
		<div
			style={{
				position: 'absolute',
				left: 160,
				top: 236,
				width: W,
				height: H + 150,
				transformOrigin: '86% 100%',
				transform: `rotate(-2.2deg) scale(${0.6 + 0.4 * s})`,
				opacity: Math.min(1, s * 1.4),
			}}
		>
			<svg
				width={W}
				height={H + 150}
				viewBox={`0 0 ${W} ${H + 150}`}
				style={{position: 'absolute', inset: 0, overflow: 'visible'}}
			>
				{/* offset "print" shadow, then the bubble with its tail toward the phone */}
				<path
					d={bubblePath(W, H)}
					transform="translate(9 10)"
					fill="rgba(20,22,28,0.38)"
				/>
				<path
					d={bubblePath(W, H)}
					fill="#FCFAF3"
					stroke="#1B1E26"
					strokeWidth={5}
					strokeLinejoin="round"
				/>
			</svg>
			<div
				style={{
					...rtl,
					position: 'absolute',
					left: 0,
					top: 0,
					width: W,
					height: H,
					display: 'flex',
					flexDirection: 'column',
					alignItems: 'center',
					justifyContent: 'center',
					textAlign: 'center',
					color: '#1B1E26',
					fontSize: 47,
					fontWeight: 500,
					lineHeight: 1.28,
				}}
			>
				<div>{TEXT.comment[0]}</div>
				<div>{TEXT.comment[1]}</div>
			</div>
			{heart > 0 ? (
				<svg
					width={92}
					height={92}
					viewBox="0 0 100 100"
					style={{
						position: 'absolute',
						left: -8,
						top: H - 52,
						transform: `scale(${heart}) rotate(-8deg)`,
						transformOrigin: '50% 60%',
						overflow: 'visible',
					}}
				>
					<circle cx="50" cy="50" r="47" fill="#FCFAF3" stroke="#1B1E26" strokeWidth="5" />
					<path
						d="M50 78 C 20 56, 22 30, 38 28 C 46 27, 50 34, 50 38 C 50 34, 54 27, 62 28 C 78 30, 80 56, 50 78 Z"
						fill="#D8362F"
						stroke="#1B1E26"
						strokeWidth="4"
						strokeLinejoin="round"
					/>
				</svg>
			) : null}
		</div>
	);
};

/** Rounded bubble with a tail from its lower right toward the phone below. */
const bubblePath = (w: number, h: number): string => {
	const r = 40;
	const tx = w - 150; // where the tail leaves the bubble
	return [
		`M ${r} 0`,
		`H ${w - r}`,
		`Q ${w} 0 ${w} ${r}`,
		`V ${h - r}`,
		`Q ${w} ${h} ${w - r} ${h}`,
		`H ${tx + 62}`,
		`L ${tx + 48} ${h + 128}`,
		`L ${tx - 14} ${h}`,
		`H ${r}`,
		`Q 0 ${h} 0 ${h - r}`,
		`V ${r}`,
		`Q 0 0 ${r} 0`,
		'Z',
	].join(' ');
};

/**
 * 085: "שניכם חופרים" next to the note in Art's hand: a paper card in handwriting, tied to the
 * note with a pencil line, shown when the instructor reads it out.
 */
export const ArtNote: React.FC<{frame: number; overVideo?: boolean}> = ({frame, overVideo = false}) => {
	if (frame < NOTE.from) {
		return null;
	}
	const s = pop(frame, NOTE.from, 8);
	const draw = interpolate(frame, [NOTE.from + 2, NOTE.from + 10], [0, 1], clamp);
	// over the reaction clip the note is being handed across the table: the line ends on it there
	const end = overVideo ? NOTE.videoAnchor : NOTE.stillAnchor;
	const lineLength = 520;
	return (
		<>
			<svg
				width={1920}
				height={1080}
				viewBox="0 0 1920 1080"
				style={{position: 'absolute', inset: 0, overflow: 'visible'}}
			>
				{/* from the card down to the note in his hand */}
				<path
					d={`M 1500 520 C 1490 ${520 + (end.y - 520) * 0.4}, ${end.x + 100} ${end.y - 60}, ${end.x} ${end.y}`}
					fill="none"
					stroke="#FCFAF3"
					strokeWidth={6}
					strokeLinecap="round"
					strokeDasharray={lineLength}
					strokeDashoffset={lineLength * (1 - draw)}
					style={{filter: 'drop-shadow(0 2px 3px rgba(0,0,0,0.55))'}}
				/>
				<circle
					cx={end.x}
					cy={end.y}
					r={9 * draw}
					fill="#FCFAF3"
					style={{filter: 'drop-shadow(0 2px 3px rgba(0,0,0,0.55))'}}
				/>
			</svg>
			<div
				style={{
					...rtl,
					position: 'absolute',
					left: 1288,
					top: 322,
					width: 476,
					height: 192,
					transformOrigin: '45% 100%',
					transform: `rotate(3.5deg) scale(${0.7 + 0.3 * s})`,
					opacity: Math.min(1, s * 1.5),
					background:
						'repeating-linear-gradient(180deg, #FFFDF4 0px, #FFFDF4 47px, #C9D6EA 47px, #C9D6EA 49px)',
					boxShadow: '8px 10px 0 rgba(20,22,28,0.35)',
					border: '3px solid #1B1E26',
					display: 'flex',
					alignItems: 'center',
					justifyContent: 'center',
					fontFamily: FONT_HAND,
					fontSize: 86,
					lineHeight: 1,
					color: '#1D2C52',
					whiteSpace: 'nowrap',
				}}
			>
				<span style={{transform: 'rotate(-2deg) translateY(-4px)', display: 'inline-block'}}>
					{TEXT.note}
				</span>
			</div>
		</>
	);
};
