// 146–147: simultaneous split screen. Freddy Fazbear on the left (shot.image), Laughing Jack on
// the right (shot.right). Each half is checked separately for its own lip-sync clip (146 / 147),
// and both halves stay on screen for the whole shot, also after one greeting has ended.
import React from 'react';
import {AbsoluteFill} from 'remotion';
import {cameraAt} from '../camera/rig';
import {CameraRig, Picture} from '../layers/Stage';
import {HEIGHT, WIDTH} from '../timeline';
import type {Shot} from '../timeline';

/** Horizontal centre of each half, as a fraction of its source image width (CLAUDE.md, rule 5). */
export const SPLIT_CENTRE = {left: 0.5, right: 0.57};
const GAP = 6;
const PANEL_W = (WIDTH - GAP) / 2;

const Panel: React.FC<{
	side: 'left' | 'right';
	shot: Shot;
	shotIndex: number;
	frame: number;
	image: string;
}> = ({side, shot, shotIndex, frame, image}) => {
	const centre = SPLIT_CENTRE[side];
	const camera = cameraAt(shotIndex, frame);
	// the two halves are two cameras: mirror the drift on one side so they do not move in lockstep
	const own = side === 'left' ? camera : {...camera, x: -camera.x * 0.8, rotate: -camera.rotate};
	return (
		<div
			style={{
				position: 'absolute',
				top: 0,
				left: side === 'left' ? 0 : PANEL_W + GAP,
				width: PANEL_W,
				height: HEIGHT,
				overflow: 'hidden',
			}}
		>
			<div
				style={{
					position: 'absolute',
					top: 0,
					left: PANEL_W / 2 - centre * WIDTH,
					width: WIDTH,
					height: HEIGHT,
				}}
			>
				<CameraRig camera={own}>
					<Picture shot={shot} image={image} />
				</CameraRig>
			</div>
		</div>
	);
};

export const SplitShot: React.FC<{shot: Shot; shotIndex: number; frame: number}> = ({
	shot,
	shotIndex,
	frame,
}) => (
	<AbsoluteFill style={{backgroundColor: '#0B0C0F'}}>
		<Panel side="left" shot={shot} shotIndex={shotIndex} frame={frame} image={shot.image} />
		<Panel side="right" shot={shot} shotIndex={shotIndex} frame={frame} image={shot.right ?? shot.image} />
	</AbsoluteFill>
);
