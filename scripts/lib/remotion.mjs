// One place for everything the scripted renders share: bundle, browser, encoder settings.
import fs from 'node:fs';
import path from 'node:path';
import {bundle} from '@remotion/bundler';
import {openBrowser, renderMedia, renderStill, selectComposition} from '@remotion/renderer';
import {COMPOSITION_ID, OUT, PUBLIC, ROOT} from './common.mjs';

/** Encoder settings of the film (also part of the chunk cache key). */
export const ENCODE = {
	codec: 'h264',
	crf: 17,
	x264Preset: 'medium',
	pixelFormat: 'yuv420p',
	colorSpace: 'bt709',
	imageFormat: 'jpeg',
	jpegQuality: 95,
};

const CHROMIUM_OPTIONS = {enableMultiProcessOnLinux: true};

/**
 * Memory. The machine this was built on has 4 cores and 15 GB shared with lip-sync generation, so
 * the defaults are conservative: one browser tab, a small cache of decoded lip-sync frames and one
 * decoding thread. Override with --concurrency N and REMOTION_VIDEO_CACHE_MB on a larger machine.
 */
export const DEFAULT_CONCURRENCY = 1;
export const MAX_SAFE_CONCURRENCY = 2;
const VIDEO_CACHE_BYTES = Math.max(128, Number(process.env.REMOTION_VIDEO_CACHE_MB) || 512) * 1024 * 1024;
const MEMORY = {offthreadVideoCacheSizeInBytes: VIDEO_CACHE_BYTES, offthreadVideoThreads: 1};

/** System headless shell if present; otherwise Remotion downloads its own on first use. */
export const browserExecutable = () => {
	const candidates = [process.env.REMOTION_BROWSER_EXECUTABLE, '/opt/pw-browsers/chromium_headless_shell'];
	return candidates.find((p) => p && fs.existsSync(p)) ?? null;
};

/** Remove a previous bundle. The public/ link inside it is unlinked first, never followed. */
const clearBundle = (dir) => {
	const link = path.join(dir, 'public');
	try {
		if (fs.lstatSync(link).isSymbolicLink()) {
			fs.unlinkSync(link);
		}
	} catch {
		// nothing there yet
	}
	fs.rmSync(dir, {recursive: true, force: true});
};

export const createBundle = async ({quiet = false} = {}) => {
	let last = -1;
	const outDir = path.join(OUT, '.cache', 'bundle');
	clearBundle(outDir);
	return bundle({
		entryPoint: path.join(ROOT, 'src', 'index.ts'),
		outDir,
		publicDir: PUBLIC,
		// public/ holds the master audio, 202 dialogue files and the lip-sync clips: link it instead
		// of copying several hundred MB on every run. The bundle is a throwaway inside out/.cache.
		symlinkPublicDir: true,
		onProgress: (p) => {
			if (!quiet && p - last >= 25) {
				last = p;
				process.stdout.write(`  bundling ${p}%\n`);
			}
		},
	});
};

/**
 * Open the bundle once and return helpers bound to it. Call close() when done.
 * `inputProps` carries the lip-sync snapshot.
 */
export const openProject = async ({inputProps, quiet = false, id = COMPOSITION_ID}) => {
	const serveUrl = await createBundle({quiet});
	const executable = browserExecutable();
	const browser = await openBrowser('chrome', {
		browserExecutable: executable,
		chromiumOptions: CHROMIUM_OPTIONS,
		chromeMode: 'headless-shell',
		logLevel: 'error',
	});
	const base = {
		serveUrl,
		inputProps,
		puppeteerInstance: browser,
		browserExecutable: executable,
		chromiumOptions: CHROMIUM_OPTIONS,
		chromeMode: 'headless-shell',
		logLevel: 'error',
		...MEMORY,
	};
	const composition = await selectComposition({...base, id});
	return {
		composition,
		serveUrl,
		/** Render frames [from, to) to an MP4. `withAudio` uses the composition's own audio track. */
		renderRange: ({from, to, output, concurrency, withAudio = false, onProgress, scale = 1}) =>
			renderMedia({
				...base,
				...ENCODE,
				scale, // output size = composition size x scale (2/3 gives 1280x720)
				composition,
				outputLocation: output,
				frameRange: [from, to - 1],
				muted: !withAudio,
				audioCodec: withAudio ? 'aac' : null,
				concurrency,
				overwrite: true,
				onProgress,
			}),
		renderFrame: ({frame, output, compositionOverride}) =>
			renderStill({
				...base,
				composition: compositionOverride ?? composition,
				frame,
				output,
				...(output.endsWith('.jpg') ? {imageFormat: 'jpeg', jpegQuality: 92} : {imageFormat: 'png'}),
				overwrite: true,
			}),
		selectOther: (otherId, props) => selectComposition({...base, id: otherId, inputProps: props}),
		close: () => browser.close({silent: true}),
	};
};
