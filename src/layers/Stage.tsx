// The picture stage: a still (plus its lip-sync clips and any graphics that live "in the room")
// under one camera transform. Everything inside moves, zooms and defocuses together, so overlays
// that belong to the photograph stay registered to it.
import React from 'react';
import {AbsoluteFill, Img, staticFile} from 'remotion';
import {cameraAt} from '../camera/rig';
import type {CameraState, ScaleLayer} from '../camera/rig';
import type {Shot} from '../timeline';
import {LipsyncLayer} from './LipsyncLayer';

const fill: React.CSSProperties = {
	position: 'absolute',
	inset: 0,
	width: '100%',
	height: '100%',
	objectFit: 'cover',
};

const Layers: React.FC<{layers: ScaleLayer[]; children: React.ReactNode}> = ({layers, children}) => {
	if (layers.length === 0) {
		return <>{children}</>;
	}
	const [first, ...rest] = layers;
	return (
		<AbsoluteFill
			style={{
				transformOrigin: `${first.origin.x * 100}% ${first.origin.y * 100}%`,
				transform: `scale(${first.scale})`,
			}}
		>
			<Layers layers={rest}>{children}</Layers>
		</AbsoluteFill>
	);
};

export const CameraRig: React.FC<{camera: CameraState; children: React.ReactNode}> = ({
	camera,
	children,
}) => (
	<AbsoluteFill style={{overflow: 'hidden', backgroundColor: '#000'}}>
		<AbsoluteFill
			style={{
				transform: `translate(${camera.x.toFixed(3)}px, ${camera.y.toFixed(3)}px) rotate(${camera.rotate.toFixed(4)}deg) scale(${camera.overscan})`,
				filter: camera.blur > 0.04 ? `blur(${camera.blur.toFixed(2)}px)` : undefined,
			}}
		>
			<Layers layers={camera.layers}>{children}</Layers>
		</AbsoluteFill>
	</AbsoluteFill>
);

/** The still of a shot with its lip-sync clips, exactly registered (same box, same fit). */
export const Picture: React.FC<{shot: Shot; image: string}> = ({shot, image}) => (
	<>
		<Img src={staticFile('characters/' + image)} style={fill} />
		<LipsyncLayer shot={shot} image={image} style={fill} />
	</>
);

/** Standard shot body: picture + in-room graphics under the shot's camera. */
export const Stage: React.FC<{
	shot: Shot;
	shotIndex: number;
	/** Absolute composition frame. */
	frame: number;
	children?: React.ReactNode;
}> = ({shot, shotIndex, frame, children}) => (
	<CameraRig camera={cameraAt(shotIndex, frame)}>
		<Picture shot={shot} image={shot.image} />
		{children}
	</CameraRig>
);
