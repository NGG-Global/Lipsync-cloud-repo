// QA composition (not part of the film): shows one lip-sync clip against the still it was made
// from, at source resolution and on the film's own time axis.
//   mode "difference"  |clip − still|: must be black everywhere except around the mouth
//   mode "clip"        the clip alone, to check which source frame a composition frame shows
//   mode "still"       the still alone
import React from 'react';
import {AbsoluteFill, Img, OffthreadVideo, Sequence, staticFile} from 'remotion';
import {nnn} from '../lipsync';
import {FRAME_MS, line as getLine} from '../timeline';

export type LipsyncCheckProps = {line: number; mode: 'difference' | 'clip' | 'still'};

const fill: React.CSSProperties = {position: 'absolute', inset: 0, width: '100%', height: '100%'};

export const LipsyncCheck: React.FC<LipsyncCheckProps> = ({line, mode}) => {
	const l = getLine(line);
	const offset = Math.round(-l.inMs / FRAME_MS);
	const frames = Math.ceil((l.outMs - l.inMs) / FRAME_MS - 1e-9);
	return (
		<AbsoluteFill style={{backgroundColor: '#000'}}>
			{mode !== 'clip' ? <Img src={staticFile('characters/' + l.image)} style={fill} /> : null}
			{mode !== 'still' ? (
				<Sequence from={-offset} durationInFrames={frames} layout="none">
					<OffthreadVideo
						muted
						src={staticFile(`lipsync/${nnn(line)}.mp4`)}
						style={{...fill, mixBlendMode: mode === 'difference' ? 'difference' : 'normal'}}
					/>
				</Sequence>
			) : null}
		</AbsoluteFill>
	);
};
