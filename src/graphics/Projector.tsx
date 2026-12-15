// Slides on the projector screens. Each slide is a flat 800x600 layout mapped onto the four
// measured corners of the screen in the photograph (perspective transform) and multiplied onto the
// white surface, so the screen's own shading, folds and edge shadow stay visible through it.
import React from 'react';
import {interpolate} from 'remotion';
import {FAZBEAR_COUNTER_FROM, POPPY_SLIDE_FROM, PROJECTOR_QUADS, TEXT} from '../direction/graphics';
import {Ltr, rtl} from '../lib/hebrew';
import {quadToMatrix3d, scaleQuad} from '../lib/homography';
import {WIDTH} from '../timeline';

const SLIDE_W = 800;
const SLIDE_H = 600;
const SOURCE_W = 1536;

const clamp = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'} as const;

const NAVY = '#27406B';
const SLIDE_INK = '#1F2733';

const SlideSurface: React.FC<{imageKey: string; opacity?: number; children: React.ReactNode}> = ({
	imageKey,
	opacity = 1,
	children,
}) => {
	const quad = PROJECTOR_QUADS[imageKey];
	if (!quad) {
		return null;
	}
	return (
		<div
			style={{
				position: 'absolute',
				left: 0,
				top: 0,
				width: SLIDE_W,
				height: SLIDE_H,
				transformOrigin: '0 0',
				transform: quadToMatrix3d(SLIDE_W, SLIDE_H, scaleQuad(quad, WIDTH / SOURCE_W)),
				mixBlendMode: 'multiply',
				opacity: opacity * 0.93,
				filter: 'blur(0.5px)',
				overflow: 'hidden',
				background: '#fff',
				color: SLIDE_INK,
				...rtl,
			}}
		>
			{children}
		</div>
	);
};

const Header: React.FC<{children: React.ReactNode; color?: string}> = ({children, color = NAVY}) => (
	<div
		style={{
			position: 'absolute',
			top: 0,
			left: 0,
			right: 0,
			height: 112,
			background: color,
			color: '#fff',
			display: 'flex',
			alignItems: 'center',
			justifyContent: 'center',
			fontSize: 58,
			fontWeight: 700,
		}}
	>
		{children}
	</div>
);

/** 033 / 037: the channel's milestone, as stated in line 033 ("הגעה לאלף רשומים"). */
const MilestoneSlide: React.FC = () => (
	<>
		<Header>{TEXT.channel}</Header>
		<div style={{position: 'absolute', top: 150, left: 0, right: 0, textAlign: 'center'}}>
			<div style={{fontSize: 232, fontWeight: 800, lineHeight: 1.05, color: NAVY}}>
				<Ltr>{TEXT.milestone.number}</Ltr>
			</div>
			<div style={{fontSize: 84, fontWeight: 500, lineHeight: 1.1}}>{TEXT.milestone.label}</div>
		</div>
	</>
);

/** 043: "Poppy Playtime / כמעט 8,000 צפיות / 3 סרטונים". */
const PoppySlide: React.FC = () => (
	<>
		<Header>
			<Ltr>{TEXT.poppy.title}</Ltr>
		</Header>
		<div style={{position: 'absolute', top: 128, left: 0, right: 0, textAlign: 'center'}}>
			<div style={{fontSize: 56, fontWeight: 500, lineHeight: 1.1}}>{TEXT.poppy.almost}</div>
			<div style={{fontSize: 170, fontWeight: 800, lineHeight: 1.0, color: NAVY}}>
				<Ltr>{TEXT.poppy.views}</Ltr>
			</div>
			<div style={{fontSize: 56, fontWeight: 500, lineHeight: 1.1}}>{TEXT.poppy.viewsLabel}</div>
		</div>
		<div
			style={{
				position: 'absolute',
				top: 468,
				left: 70,
				right: 70,
				borderTop: `4px solid ${NAVY}`,
				paddingTop: 14,
				textAlign: 'center',
				fontSize: 58,
				fontWeight: 700,
				lineHeight: 1.2,
			}}
		>
			<Ltr>{TEXT.poppy.videos}</Ltr> {TEXT.poppy.videosLabel}
		</div>
	</>
);

/** 115–117: Fazbear's deck. The counter "1 מתוך 72" is revealed only at 117. */
const FazbearSlide: React.FC<{counter: number}> = ({counter}) => {
	const c = TEXT.fazbear.counter;
	return (
		<>
			<div style={{position: 'absolute', top: 0, left: 0, right: 0, height: 54, background: '#6B3F1D'}} />
			<div style={{position: 'absolute', top: 54, left: 0, right: 0, height: 12, background: '#D9902F'}} />
			<div
				style={{
					position: 'absolute',
					top: 176,
					left: 20,
					right: 20,
					textAlign: 'center',
					fontSize: 104,
					fontWeight: 800,
					lineHeight: 1.1,
					color: '#4A2A12',
					whiteSpace: 'nowrap',
				}}
			>
				{TEXT.fazbear.title}
			</div>
			<div
				style={{
					position: 'absolute',
					top: 314,
					left: 270,
					right: 270,
					height: 8,
					background: '#D9902F',
				}}
			/>
			{/* bottom-left: clear of the paw and clicker that overlap the screen's bottom-right corner */}
			<div
				style={{
					position: 'absolute',
					left: 34,
					bottom: 26,
					fontSize: 64,
					fontWeight: 700,
					color: '#4A2A12',
					opacity: counter,
					transform: `scale(${0.9 + 0.1 * counter})`,
					transformOrigin: 'left bottom',
					whiteSpace: 'nowrap',
				}}
			>
				<Ltr>{c.current}</Ltr> {c.of} <Ltr>{c.total}</Ltr>
			</div>
		</>
	);
};

/** Whatever is on the projector for this picture at this frame (nothing for other pictures). */
export const ProjectorLayer: React.FC<{imageKey: string; frame: number}> = ({imageKey, frame}) => {
	if (imageKey === 'FAZ-02_Presentation') {
		const counter = interpolate(frame, [FAZBEAR_COUNTER_FROM, FAZBEAR_COUNTER_FROM + 4], [0, 1], clamp);
		return (
			<SlideSurface imageKey={imageKey}>
				<FazbearSlide counter={counter} />
			</SlideSurface>
		);
	}
	if (imageKey === 'SCP-03_Presentation' || imageKey === 'SCP-03B_Screen') {
		// a projector changes slide almost instantly: 2-frame dissolve
		const poppy = interpolate(frame, [POPPY_SLIDE_FROM - 1, POPPY_SLIDE_FROM + 1], [0, 1], clamp);
		return (
			<>
				{poppy < 1 ? (
					<SlideSurface imageKey={imageKey} opacity={1 - poppy}>
						<MilestoneSlide />
					</SlideSurface>
				) : null}
				{poppy > 0 ? (
					<SlideSurface imageKey={imageKey} opacity={poppy}>
						<PoppySlide />
					</SlideSurface>
				) : null}
			</>
		);
	}
	return null;
};
