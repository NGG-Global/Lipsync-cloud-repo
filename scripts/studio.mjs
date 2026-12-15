#!/usr/bin/env node
// npm run studio — Remotion Studio. The composition reads public/lipsync/manifest.json itself when
// it starts (src/lipsync.ts), so reloading the page picks up newly generated clips.
import {spawn} from 'node:child_process';
import {ROOT} from './lib/common.mjs';
import {ensureSrt} from './lib/srt.mjs';

ensureSrt();
const child = spawn('npx', ['remotion', 'studio', 'src/index.ts', ...process.argv.slice(2)], {cwd: ROOT, stdio: 'inherit'});
child.on('exit', (code) => process.exit(code ?? 0));
