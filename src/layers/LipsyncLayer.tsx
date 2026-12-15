// Muted lip-sync clips laid over the still they were generated from. Only the face region of a
// clip is shown (soft-edged mask, src/lipsync.ts): everything else on screen stays the still.
import React from 'react';
import {OffthreadVideo, Sequence, useCurrentFrame} from 'remotion';
import {clipOpacity, clipSegments, regionMask, useLipsync} from '../lipsync';
import type {ClipSegment} from '../lipsync';
import {silentRanges, useSilent} from '../silent';
import type {Shot} from '../timeline';

const Clip: React.FC<{segment: ClipSegment; style: React.CSSProperties}> = ({segment, style}) => {
	// inside the <Sequence> below, frame 0 is composition frame `segment.from`
	const local = useCurrentFrame();
	const k = segment.from + local + segment.offset;
	return (
		<OffthreadVideo
			muted
			src={segment.src}
			// source frame shown at local frame 0; from there the clip advances 1:1 with the film
			trimBefore={segment.from + segment.offset}
			style={{...style, ...regionMask(segment.region), opacity: clipOpacity(k, segment.frames)}}
		/>
	);
};

export const LipsyncLayer: React.FC<{shot: Shot; image: string; style: React.CSSProperties}> = ({
	shot,
	image,
	style,
}) => {
	const snapshot = useLipsync();
	// where a reaction clip replaces the picture, the speaker is not on screen: no lip-sync there
	const segments = clipSegments(shot, image, snapshot, silentRanges(useSilent()));
	return (
		<>
			{segments.map((s) => (
				<Sequence
					key={`${s.line.id}-${s.from}`}
					layout="none"
					from={s.from - shot.fromFrame}
					durationInFrames={s.to - s.from}
					name={`lipsync ${s.line.id}`}
				>
					<Clip segment={s} style={style} />
				</Sequence>
			))}
		</>
	);
};
