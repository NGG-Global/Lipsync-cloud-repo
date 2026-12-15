// Locally bundled fonts (no network at render time). The files come from the @fontsource npm
// packages pinned in package.json; both families are licensed under the SIL Open Font License 1.1:
//   Heebo         (Oded Ezer)        - all titles, lower thirds, slides and interface text
//   Gveret Levin  (AlefAlefAlef)     - Art's handwritten note
// Each family is loaded as a Hebrew face plus a Latin face (digits, punctuation, "Poppy Playtime").
import {cancelRender, continueRender, delayRender} from 'remotion';
import gveretHebrew from '@fontsource/gveret-levin/files/gveret-levin-hebrew-400-normal.woff2';
import gveretLatin from '@fontsource/gveret-levin/files/gveret-levin-latin-400-normal.woff2';
import heeboHebrew400 from '@fontsource/heebo/files/heebo-hebrew-400-normal.woff2';
import heeboHebrew500 from '@fontsource/heebo/files/heebo-hebrew-500-normal.woff2';
import heeboHebrew700 from '@fontsource/heebo/files/heebo-hebrew-700-normal.woff2';
import heeboHebrew800 from '@fontsource/heebo/files/heebo-hebrew-800-normal.woff2';
import heeboLatin400 from '@fontsource/heebo/files/heebo-latin-400-normal.woff2';
import heeboLatin500 from '@fontsource/heebo/files/heebo-latin-500-normal.woff2';
import heeboLatin700 from '@fontsource/heebo/files/heebo-latin-700-normal.woff2';
import heeboLatin800 from '@fontsource/heebo/files/heebo-latin-800-normal.woff2';

const HEBREW_RANGE = 'U+0590-05FF, U+200C-2010, U+20AA, U+25CC, U+FB1D-FB4F';
const LATIN_RANGE =
	'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+2011-206F, U+20AC, U+2122, U+2212, U+2215';

type Face = {family: string; weight: string; url: string; range: string};

const FACES: Face[] = [
	{family: 'Heebo', weight: '400', url: heeboHebrew400, range: HEBREW_RANGE},
	{family: 'Heebo', weight: '500', url: heeboHebrew500, range: HEBREW_RANGE},
	{family: 'Heebo', weight: '700', url: heeboHebrew700, range: HEBREW_RANGE},
	{family: 'Heebo', weight: '800', url: heeboHebrew800, range: HEBREW_RANGE},
	{family: 'Heebo', weight: '400', url: heeboLatin400, range: LATIN_RANGE},
	{family: 'Heebo', weight: '500', url: heeboLatin500, range: LATIN_RANGE},
	{family: 'Heebo', weight: '700', url: heeboLatin700, range: LATIN_RANGE},
	{family: 'Heebo', weight: '800', url: heeboLatin800, range: LATIN_RANGE},
	{family: 'Gveret Levin', weight: '400', url: gveretHebrew, range: HEBREW_RANGE},
	{family: 'Gveret Levin', weight: '400', url: gveretLatin, range: LATIN_RANGE},
];

let started = false;

/** Load every face once and hold the render until all of them are usable. */
export const loadFonts = (): void => {
	if (started || typeof document === 'undefined') {
		return;
	}
	started = true;
	const handle = delayRender('Loading the bundled Hebrew fonts');
	Promise.all(
		FACES.map(async (f) => {
			const face = new FontFace(f.family, `url(${f.url}) format('woff2')`, {
				weight: f.weight,
				style: 'normal',
				unicodeRange: f.range,
			});
			await face.load();
			document.fonts.add(face);
		}),
	)
		.then(() => continueRender(handle))
		.catch((err) => cancelRender(err));
};
