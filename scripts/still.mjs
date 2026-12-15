#!/usr/bin/env node
// Render single frames for inspection:  npm run still -- 578 4000 9290 [--out out/stills] [--jpg]
// Options: --comp LipsyncCheck --props '{"line":6,"mode":"difference"}' renders the QA composition.
//          --no-lipsync | --force-lipsync 6,19 [--whole-frame]   stills only / use these clips
//          regardless of the manifest (optionally without the face mask)
import fs from 'node:fs';
import path from 'node:path';
import {COMPOSITION_ID, OUT, parseArgs, rel} from './lib/common.mjs';
import {describeSnapshot, forcedSnapshot, lipsyncSnapshot} from './lib/lipsync-snapshot.mjs';
import {openProject} from './lib/remotion.mjs';
import {describeSilent, silentSnapshot} from './lib/silent-snapshot.mjs';

const args = parseArgs();
const frames = args._.map(Number).filter((n) => Number.isInteger(n) && n >= 0);
if (frames.length === 0) {
	console.error('usage: npm run still -- <frame> [<frame> ...] [--out dir] [--jpg] [--comp id --props json]');
	process.exit(2);
}
const outDir = path.resolve(args.out && args.out !== true ? args.out : path.join(OUT, 'stills'));
fs.mkdirSync(outDir, {recursive: true});

const snap = lipsyncSnapshot();
// QA switches for A/B comparisons of the overlay. They bypass the manifest for these stills only.
if (args['no-lipsync']) {
	snap.snapshot = {source: 'forced off (--no-lipsync)', clips: {}};
} else if (args['force-lipsync'] && args['force-lipsync'] !== true) {
	snap.snapshot = forcedSnapshot(String(args['force-lipsync']).split(',').map(Number));
	if (args['whole-frame']) {
		// show the clip over the whole picture (no face mask): used to measure what the mask avoids
		for (const clip of Object.values(snap.snapshot.clips)) {
			delete clip.region;
		}
	}
	const clips = snap.snapshot.clips;
	console.log(`lip-sync forced on for: ${Object.keys(clips).join(', ') || 'nothing (clips not found)'}`);
} else {
	console.log(describeSnapshot(snap));
}
const id = args.comp && args.comp !== true ? args.comp : COMPOSITION_ID;
const silent = silentSnapshot();
if (args['no-silent']) {
	silent.snapshot = {source: 'forced off (--no-silent)', segments: []};
} else {
	console.log(describeSilent(silent));
}
const inputProps = id === COMPOSITION_ID ? {lipsync: snap.snapshot, silent: silent.snapshot} : JSON.parse(args.props ?? '{}');
const project = await openProject({inputProps, id, quiet: true});
try {
	for (const frame of frames) {
		const name = `${args.name && args.name !== true ? args.name : id === COMPOSITION_ID ? 'f' : id}_${String(frame).padStart(5, '0')}.${args.jpg ? 'jpg' : 'png'}`;
		const output = path.join(outDir, name);
		await project.renderFrame({frame, output});
		console.log(rel(output));
	}
} finally {
	await project.close();
}
