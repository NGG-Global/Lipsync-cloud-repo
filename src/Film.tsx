// "Laila Lavan — 1000 subscribers special": the edit.
//
// Structure of the composition
//   1. the master audio, once, from frame 0 to the end (nothing else produces sound)
//   2. one <Sequence> per shot of timeline.json, at its absolute frames
//      still → lip-sync clips → in-room graphics, all under the shot's camera
//   3. screen-space graphics (titles, lower thirds, indicators), the final fade
import React from 'react';
import {AbsoluteFill, Audio, Sequence, staticFile, useCurrentFrame} from 'remotion';
import {
	COMMENT,
	CREDIT_SHOT_INDEX,
	LOWER_THIRDS,
	NOTE,
	OPENING_TITLE,
	POST_CREDITS_FROM,
	RECORDING,
	SIGNAL,
	SMALL_TITLE,
	SUBSCRIBE,
} from './direction/graphics';
import {loadFonts} from './fonts';
import {ArtNote, CommentBubble} from './graphics/InRoom';
import {ProjectorLayer} from './graphics/Projector';
import {SignalInterference} from './graphics/SignalInterference';
import {
	ClosingCredit,
	FinalFade,
	LowerThird,
	OpeningTitle,
	PostCreditsVignette,
	RecIndicator,
	SmallTitle,
	SubscribePrompt,
} from './graphics/Titles';
import {VideoCallFrame} from './graphics/VideoCall';
import {SilentReactions} from './layers/SilentReactions';
import {Stage} from './layers/Stage';
import {EMPTY_SNAPSHOT, LipsyncContext} from './lipsync';
import type {FilmProps} from './lipsync';
import {EMPTY_SILENT, SilentContext, silentSegmentAt, useSilent} from './silent';
import {SplitShot} from './shots/SplitShot';
import {DURATION_IN_FRAMES, SHOTS, imageFolder, imageKey} from './timeline';
import type {Shot} from './timeline';

loadFonts();

const NESSIE_FOLDER = '10_Nessie';
const FIRST_NESSIE_SHOT = SHOTS.findIndex((s) => imageFolder(s.image) === NESSIE_FOLDER);

/** Graphics that belong to the photograph on screen (they move with the camera). */
const InRoomGraphics: React.FC<{image: string; frame: number; overVideo?: boolean}> = ({
	image,
	frame,
	overVideo = false,
}) => {
	const key = imageKey(image);
	return (
		<>
			<ProjectorLayer imageKey={key} frame={frame} />
			{key === COMMENT.image ? <CommentBubble frame={frame} /> : null}
			{key === NOTE.image ? <ArtNote frame={frame} overVideo={overVideo} /> : null}
		</>
	);
};

const ShotView: React.FC<{shot: Shot; index: number}> = ({shot, index}) => {
	const local = useCurrentFrame();
	const frame = shot.fromFrame + local; // absolute composition frame
	// a reaction clip replaces this picture right now (src/layers/SilentReactions.tsx): the shot
	// stays mounted underneath as it is, but its in-room graphics move up, above the video
	const replaced = Boolean(silentSegmentAt(useSilent(), frame));

	if (shot.action === 'split') {
		return <SplitShot shot={shot} shotIndex={index} frame={frame} />;
	}

	let body = (
		<Stage shot={shot} shotIndex={index} frame={frame}>
			{replaced ? null : <InRoomGraphics image={shot.image} frame={frame} />}
		</Stage>
	);

	if (imageFolder(shot.image) === NESSIE_FOLDER) {
		body = (
			<VideoCallFrame local={local} joining={index === FIRST_NESSIE_SHOT}>
				{body}
			</VideoCallFrame>
		);
	}

	if (imageKey(shot.image) === SIGNAL.image && frame >= SIGNAL.from && frame < SIGNAL.to) {
		body = <SignalInterference frame={frame}>{body}</SignalInterference>;
	}

	if (index === CREDIT_SHOT_INDEX) {
		return (
			<AbsoluteFill>
				{body}
				<ClosingCredit duration={shot.toFrame - shot.fromFrame} />
			</AbsoluteFill>
		);
	}
	return body;
};

const Cue: React.FC<{from: number; to: number; name: string; children: React.ReactNode}> = ({
	from,
	to,
	name,
	children,
}) => (
	<Sequence from={from} durationInFrames={to - from} name={name}>
		{children}
	</Sequence>
);

export const Film: React.FC<FilmProps> = ({lipsync, silent}) => (
	<SilentContext.Provider value={silent ?? EMPTY_SILENT}>
	<LipsyncContext.Provider value={lipsync ?? EMPTY_SNAPSHOT}>
		<AbsoluteFill style={{backgroundColor: '#000'}}>
			{/* The only sound in the film. */}
			<Audio src={staticFile('audio/master.wav')} />

			{SHOTS.map((shot, i) => (
				<Sequence
					key={shot.fromFrame}
					from={shot.fromFrame}
					durationInFrames={shot.toFrame - shot.fromFrame}
					name={`${String(i).padStart(3, '0')} ${imageKey(shot.image)} (${shot.action})`}
				>
					<ShotView shot={shot} index={i} />
				</Sequence>
			))}

			{/* Overrides: reaction clips of the silent characters replace the picture, below all graphics. */}
			<SilentReactions
				renderGraphics={(image, frame) => <InRoomGraphics image={image} frame={frame} overVideo />}
			/>

			<Cue from={POST_CREDITS_FROM} to={DURATION_IN_FRAMES} name="post-credits vignette">
				<PostCreditsVignette />
			</Cue>

			<Cue {...OPENING_TITLE} name="opening title">
				<OpeningTitle duration={OPENING_TITLE.to - OPENING_TITLE.from} />
			</Cue>
			<Cue {...SMALL_TITLE} name="small title (006)">
				<SmallTitle duration={SMALL_TITLE.to - SMALL_TITLE.from} />
			</Cue>
			{LOWER_THIRDS.map((lt) => (
				<Cue key={lt.line} from={lt.from} to={lt.to} name={`lower third ${lt.line}`}>
					<LowerThird name={lt.name} duration={lt.to - lt.from} />
				</Cue>
			))}
			<Cue {...SUBSCRIBE} name="subscribe request (112)">
				<SubscribePrompt duration={SUBSCRIBE.to - SUBSCRIBE.from} />
			</Cue>
			{RECORDING.map((r) => (
				<Cue key={r.from} from={r.from} to={r.to} name="recording indicator">
					<RecIndicator duration={r.to - r.from} />
				</Cue>
			))}

			<FinalFade />
		</AbsoluteFill>
	</LipsyncContext.Provider>
	</SilentContext.Provider>
);
