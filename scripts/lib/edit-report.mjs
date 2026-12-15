// Load src/qa/edit-report.ts in Node: the camera, graphics and lip-sync modules the film is
// rendered from are bundled as they are, so the QA report states facts about the real edit.
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {OUT, ROOT} from './common.mjs';

export const loadEditReport = async (silentSnapshot) => {
	const outfile = path.join(OUT, '.cache', 'edit-report.mjs');
	await build({
		entryPoints: [path.join(ROOT, 'src', 'qa', 'edit-report.ts')],
		bundle: true,
		platform: 'node',
		format: 'esm',
		outfile,
		external: ['remotion', 'react', 'react/jsx-runtime'],
		logLevel: 'silent',
	});
	const mod = await import(`${pathToFileURL(outfile).href}?t=${Date.now()}`);
	return mod.editReport(silentSnapshot);
};
