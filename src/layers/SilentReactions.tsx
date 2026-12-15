// Overrides layer: the reaction clips of the silent characters (docs/SILENT_CLIPS.md).
//
// One <Sequence> per segment of the manifest, at its absolute frames. Inside it, full frame and
// without any camera move: the character's still (fallback, so a decoding problem can never show
// black), the muted clip on top, then the graphics that belong to that picture (Art's note caption).
// It sits above the shots and below every screen-space graphic. The base shots draw no lip-sync and
// no in-room graphics inside these ranges (src/Film.tsx, src/lipsync.ts).
//
// The layer is a pure function of the manifest: one Sequence per segment id, so mounting it again
// or re-running the preparation never duplicates anything.
import React from 'react';
import {AbsoluteFill, Freeze, Img, OffthreadVideo, Sequence, staticFile, useCurrentFrame} from 'remotion';
import {useSilent} from '../silent';
import type {SilentSegment} from '../silent';

const cover: React.CSSProperties = {
	position: 'absolute',
	inset: 0,
	width: '100%',
	height: '100%',
	objectFit: 'cover',
};

const Reaction: React.FC<{
	segment: SilentSegment;
	renderGraphics?: (image: string, frame: number) => React.ReactNode;
}> = ({segment, renderGraphics}) => {
	const local = useCurrentFrame(); // 0 at segment.fromFrame: the clip's own clock
	// "freeze" segments: after the movement, hold exactly one frame so the picture is perfectly still
	const held = Math.min(local, segment.motionFrames - 1);
	return (
		<AbsoluteFill style={{backgroundColor: '#000', overflow: 'hidden'}}>
			<Img src={staticFile('characters/' + segment.stillImage)} style={cover} />
			<Freeze frame={held}>
				<OffthreadVideo muted src={staticFile(segment.cache)} style={cover} />
			</Freeze>
			{renderGraphics ? renderGraphics(segment.stillImage, segment.fromFrame + local) : null}
		</AbsoluteFill>
	);
};

export const SilentReactions: React.FC<{
	/** Graphics that belong to the picture (they must stay above the video). */
	renderGraphics?: (image: string, frame: number) => React.ReactNode;
}> = ({renderGraphics}) => {
	const {segments} = useSilent();
	return (
		<>
			{segments.map((s) => (
				<Sequence
					key={s.id}
					from={s.fromFrame}
					durationInFrames={s.toFrame - s.fromFrame}
					name={`silent reaction: ${s.id}`}
				>
					<Reaction segment={s} renderGraphics={renderGraphics} />
				</Sequence>
			))}
		</>
	);
};
