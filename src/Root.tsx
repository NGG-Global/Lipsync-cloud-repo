import React from 'react';
import {Composition} from 'remotion';
import {Film} from './Film';
import {calculateFilmMetadata} from './lipsync';
import type {FilmProps} from './lipsync';
import {LipsyncCheck} from './qa/LipsyncCheck';
import type {LipsyncCheckProps} from './qa/LipsyncCheck';
import {DURATION_IN_FRAMES, FPS, HEIGHT, WIDTH} from './timeline';

const filmDefaults: FilmProps = {lipsync: null, silent: null};
const checkDefaults: LipsyncCheckProps = {line: 6, mode: 'difference'};

export const Root: React.FC = () => (
	<>
		<Composition
			id="Laila1000"
			component={Film}
			width={WIDTH}
			height={HEIGHT}
			fps={FPS}
			durationInFrames={DURATION_IN_FRAMES}
			defaultProps={filmDefaults}
			calculateMetadata={calculateFilmMetadata}
		/>
		{/* QA only: a lip-sync clip against its still at source resolution (scripts/validate.mjs). */}
		<Composition
			id="LipsyncCheck"
			component={LipsyncCheck}
			width={1536}
			height={864}
			fps={FPS}
			durationInFrames={DURATION_IN_FRAMES}
			defaultProps={checkDefaults}
		/>
	</>
);
