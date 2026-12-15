// Nessie joins by video call (from line 097 on): a simple conferencing tile with her label
// "נסי • מארחת". The tile is large so the boat in NES-03 stays clearly visible.
import React from 'react';
import {AbsoluteFill, Easing, interpolate} from 'remotion';
import {TEXT} from '../direction/graphics';
import {Heb, rtl} from '../lib/hebrew';
import {HEIGHT, WIDTH} from '../timeline';

const clamp = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'} as const;

export const TILE = {left: 160, top: 46, width: 1600, height: 900};
const SCALE = TILE.width / WIDTH;

const Button: React.FC<{color: string; children: React.ReactNode}> = ({color, children}) => (
	<div
		style={{
			width: 46,
			height: 46,
			borderRadius: 23,
			background: color,
			display: 'flex',
			alignItems: 'center',
			justifyContent: 'center',
		}}
	>
		<svg width={24} height={24} viewBox="0 0 24 24" fill="none" stroke="#E9EDF2" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
			{children}
		</svg>
	</div>
);

const MicIcon = (
	<>
		<rect x="9" y="3" width="6" height="11" rx="3" />
		<path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
	</>
);
const CamIcon = (
	<>
		<rect x="3" y="7" width="12" height="10" rx="2" />
		<path d="M15 11l6-3v8l-6-3z" />
	</>
);
const HangIcon = <path d="M4 14c5-5 11-5 16 0l-2.5 2.5-3-2v-2.2a8 8 0 0 0-5 0v2.2l-3 2z" fill="#E9EDF2" stroke="none" />;

export const VideoCallFrame: React.FC<{
	/** Frames since this shot started (for the join animation). */
	local: number;
	/** True on the shot in which Nessie joins the call (097). */
	joining: boolean;
	children: React.ReactNode;
}> = ({local, joining, children}) => {
	const join = joining
		? interpolate(local, [0, 7], [0, 1], {...clamp, easing: Easing.out(Easing.cubic)})
		: 1;
	return (
		<AbsoluteFill style={{backgroundColor: '#15181D'}}>
			<div
				style={{
					position: 'absolute',
					...TILE,
					borderRadius: 20,
					overflow: 'hidden',
					backgroundColor: '#000',
					boxShadow: '0 0 0 3px rgba(111, 190, 138, 0.95), 0 14px 40px rgba(0,0,0,0.5)',
					opacity: join,
					transform: `scale(${0.965 + 0.035 * join})`,
				}}
			>
				<div
					style={{
						position: 'absolute',
						left: 0,
						top: 0,
						width: WIDTH,
						height: HEIGHT,
						transformOrigin: '0 0',
						transform: `scale(${SCALE})`,
					}}
				>
					{children}
				</div>
				<div
					style={{
						...rtl,
						position: 'absolute',
						right: 22,
						bottom: 20,
						display: 'flex',
						alignItems: 'center',
						gap: 12,
						background: 'rgba(12, 14, 18, 0.78)',
						color: '#F2F4F7',
						borderRadius: 10,
						padding: '8px 18px 9px 16px',
						fontSize: 32,
						fontWeight: 500,
						lineHeight: 1.25,
						whiteSpace: 'nowrap',
					}}
				>
					<Heb style={{fontWeight: 700}}>{TEXT.nessie[0]}</Heb>
					<span style={{opacity: 0.6}}>•</span>
					<Heb>{TEXT.nessie[1]}</Heb>
				</div>
			</div>
			<div
				style={{
					position: 'absolute',
					left: 0,
					width: WIDTH,
					top: TILE.top + TILE.height + 17,
					display: 'flex',
					justifyContent: 'center',
					gap: 22,
					direction: 'ltr',
					opacity: join,
				}}
			>
				<Button color="#2A2F37">{MicIcon}</Button>
				<Button color="#2A2F37">{CamIcon}</Button>
				<Button color="#C8372D">{HangIcon}</Button>
			</div>
		</AbsoluteFill>
	);
};
