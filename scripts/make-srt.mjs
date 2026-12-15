#!/usr/bin/env node
// npm run srt — write out/Laila_Lavan_1000.srt from timeline.json (text only, no performance tags).
import {rel} from './lib/common.mjs';
import {writeSrt} from './lib/srt.mjs';

const r = writeSrt();
console.log(`${rel(r.file)}: ${r.cues} cues`);
console.log(
	`${r.approximate.length} long lines were split at punctuation; timing inside those lines is proportional to text length (approximate): ${r.approximate.join(', ')}`,
);
