// 087: Slender Man's pre-recorded "reply" arrives as signal interference (the sound is already in
// the master). Gentle by design: a few horizontal bands tear sideways and roll slowly, the colour
// channels drift apart by a few pixels and a soft bar travels down the picture. Nothing flashes:
// every parameter changes smoothly and the overall brightness stays constant.
import React from 'react';
import {AbsoluteFill, Easing, interpolate} from 'remotion';
import {SIGNAL} from '../direction/graphics';
import {HEIGHT, WIDTH} from '../timeline';

const clamp = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'} as const;
const ROLL = 420; // px of travel available to the rolling noise field

export const signalStrength = (frame: number): number => {
	const local = frame - SIGNAL.from;
	const length = SIGNAL.to - SIGNAL.from;
	if (local < 0 || local >= length) {
		return 0;
	}
	const env = Math.min(
		interpolate(local, [0, 8], [0, 1], {...clamp, easing: Easing.out(Easing.quad)}),
		interpolate(local, [length - 11, length - 1], [1, 0], {...clamp, easing: Easing.in(Easing.quad)}),
	);
	// slow swell (about 1 Hz), never a flicker
	const swell = 0.72 + 0.28 * Math.sin((Math.PI * 2 * local) / 27 + 0.6);
	return env * swell;
};

export const SignalInterference: React.FC<{frame: number; children: React.ReactNode}> = ({
	frame,
	children,
}) => {
	const k = signalStrength(frame);
	if (k <= 0) {
		return <>{children}</>;
	}
	const local = frame - SIGNAL.from;
	const roll = (local / (SIGNAL.to - SIGNAL.from)) * ROLL; // constant, slow upward roll of the bands
	const tear = 60 * k; // displacement scale; the busiest band moves about 0.4 x this
	const chroma = 3.2 * k;
	const barY = interpolate(local, [0, SIGNAL.to - SIGNAL.from], [-0.2, 1.1]) * HEIGHT;
	return (
		<AbsoluteFill style={{overflow: 'hidden', backgroundColor: '#000'}}>
			<svg width={0} height={0} style={{position: 'absolute'}}>
				<defs>
					<filter
						id="laila-signal"
						x="0"
						y="0"
						width="1"
						height="1"
						colorInterpolationFilters="sRGB"
					>
						{/* horizontal bands: noise that only varies with y */}
						<feTurbulence type="fractalNoise" baseFrequency="0.00002 0.007" numOctaves={2} seed={11} result="noise" />
						{/* keep R as the band signal, neutral G/B, opaque alpha */}
						<feColorMatrix in="noise" type="matrix" values="1 0 0 0 0  0 0 0 0 0.5  0 0 0 0 0.5  0 0 0 0 1" result="bands" />
						{/* most of the picture stays put; only the strongest bands tear */}
						<feComponentTransfer in="bands" result="map">
							<feFuncR type="table" tableValues="0.05 0.05 0.3 0.5 0.5 0.5 0.5 0.7 0.95 0.95" />
						</feComponentTransfer>
						<feDisplacementMap in="SourceGraphic" in2="map" scale={tear} xChannelSelector="R" yChannelSelector="G" result="torn" />
						{/* colour channels drift apart */}
						<feColorMatrix in="torn" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="r" />
						<feOffset in="r" dx={chroma} result="r2" />
						<feColorMatrix in="torn" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="g" />
						<feColorMatrix in="torn" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="b" />
						<feOffset in="b" dx={-chroma} result="b2" />
						<feComposite in="r2" in2="g" operator="arithmetic" k1={0} k2={1} k3={1} k4={0} result="rg" />
						<feComposite in="rg" in2="b2" operator="arithmetic" k1={0} k2={1} k3={1} k4={0} />
					</filter>
				</defs>
			</svg>
			{/* slight overscan hides the transparent pixels the displacement pulls in at the edges */}
			<AbsoluteFill style={{transform: 'scale(1.03)'}}>
				{/* The filtered box slides up while its content slides down by the same amount: the
				    picture stays still on screen and the noise field (fixed to the box) rolls past it. */}
				<div
					style={{
						position: 'absolute',
						left: 0,
						top: 0,
						width: WIDTH,
						height: HEIGHT + ROLL,
						transform: `translateY(${-roll}px)`,
						filter: 'url(#laila-signal)',
					}}
				>
					<div
						style={{
							position: 'absolute',
							left: 0,
							top: 0,
							width: WIDTH,
							height: HEIGHT,
							transform: `translateY(${roll}px)`,
						}}
					>
						{children}
					</div>
				</div>
			</AbsoluteFill>
			{/* faint scan lines and a soft travelling bar */}
			<AbsoluteFill
				style={{
					opacity: 0.1 * k,
					background:
						'repeating-linear-gradient(180deg, rgba(0,0,0,0.9) 0px, rgba(0,0,0,0.9) 2px, rgba(0,0,0,0) 2px, rgba(0,0,0,0) 5px)',
				}}
			/>
			<div
				style={{
					position: 'absolute',
					left: 0,
					width: WIDTH,
					top: barY,
					height: 190,
					opacity: 0.11 * k,
					background:
						'linear-gradient(180deg, rgba(255,255,255,0) 0%, rgba(255,255,255,1) 45%, rgba(255,255,255,1) 55%, rgba(255,255,255,0) 100%)',
				}}
			/>
		</AbsoluteFill>
	);
};
