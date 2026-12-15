// Remotion CLI / Studio configuration (used by `npm run studio` and by `npx remotion ...`).
// The scripted pipeline (scripts/render.mjs, preview.mjs, still.mjs) sets the same values through
// scripts/lib/remotion.mjs, so both paths render identically.
import {existsSync} from 'node:fs';
import {Config} from '@remotion/cli/config';

Config.setVideoImageFormat('jpeg');
Config.setJpegQuality(95);
Config.setPixelFormat('yuv420p');
Config.setCodec('h264');
Config.setColorSpace('bt709');
Config.setCrf(17);
// Conservative memory use (4 cores / 15 GB shared with lip-sync generation); raise on a larger machine.
Config.setConcurrency(1);
Config.setOffthreadVideoCacheSizeInBytes(512 * 1024 * 1024);
Config.setChromeMode('headless-shell');
Config.setOverwriteOutput(true);

// Use a system Chromium headless shell when one is present; otherwise Remotion downloads its own
// (`npx remotion browser ensure`).
const candidates = [
	process.env.REMOTION_BROWSER_EXECUTABLE,
	'/opt/pw-browsers/chromium_headless_shell',
].filter((p): p is string => Boolean(p));
const browser = candidates.find((p) => existsSync(p));
if (browser) {
	Config.setBrowserExecutable(browser);
}
