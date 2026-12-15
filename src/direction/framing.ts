// Per-image framing notes. Coordinates are fractions of the source image (0..1, origin top-left).
//
//   face       where the eyes/mouth of the subject are: the default zoom centre, so a push never
//              pushes the face out of frame.
//   base       resting zoom for the image (1 = cover fit of the 1536x864 source in 1920x1080).
//              Raised only where the brief asks to reduce background extras (Kramer, SQUID-02).
//   anchor     zoom centre used for `base` when it should differ from the face (e.g. keep the
//              subject and crop the side where the extras sit).
//   interview  talking-head set-up on a tripod: almost no handheld movement, quiet camera.
//   webcam     the picture comes from a video call: no handheld movement at all.
//
// Total zoom (base x move x punch-in) is clamped to MAX_TOTAL_ZOOM in src/camera/rig.ts because the
// sources are 1536 px wide and are already scaled 1.25x to fill 1920.

export type Point = {x: number; y: number};

export type Framing = {
	face: Point;
	base?: number;
	anchor?: Point;
	interview?: boolean;
	webcam?: boolean;
};

export const FRAMING: Record<string, Framing> = {
	// 01 SCP instructor
	'SCP-01_Base': {face: {x: 0.41, y: 0.27}},
	'SCP-01B_Coffee': {face: {x: 0.42, y: 0.28}},
	'SCP-03_Presentation': {face: {x: 0.6, y: 0.36}}, // between the screen and the instructor
	'SCP-03B_Screen': {face: {x: 0.6, y: 0.34}},
	'SCP-04_Deadpan': {face: {x: 0.5, y: 0.42}},
	'SCP-05_Frustrated': {face: {x: 0.33, y: 0.38}},
	'SCP-06_Report': {face: {x: 0.42, y: 0.3}},
	'SCP-07_Cake': {face: {x: 0.47, y: 0.24}},
	'SCP-08_Interview': {face: {x: 0.42, y: 0.33}, interview: true},
	// 02 Pennywise
	'PEN-01_Base': {face: {x: 0.48, y: 0.3}},
	'PEN-02_Outrage': {face: {x: 0.49, y: 0.33}},
	'PEN-03_SideEye': {face: {x: 0.48, y: 0.33}},
	'PEN-04_Interview': {face: {x: 0.4, y: 0.33}, interview: true},
	'PEN-05_Behind_Freddy_Fazbear': {face: {x: 0.42, y: 0.36}},
	// 03 Freddy Krueger (keep the hat: its crown sits at y ~ 0.05)
	'KRU-01_Base': {face: {x: 0.4, y: 0.36}},
	'KRU-02_Leaning': {face: {x: 0.44, y: 0.34}},
	'KRU-03_Smirk': {face: {x: 0.5, y: 0.42}},
	'KRU-04_Interview': {face: {x: 0.4, y: 0.34}, interview: true},
	// 04 Freddy Fazbear (top hat at y ~ 0.07)
	'FAZ-01_Base': {face: {x: 0.5, y: 0.3}},
	'FAZ-02_Presentation': {face: {x: 0.55, y: 0.33}},
	'FAZ-03_Confused': {face: {x: 0.5, y: 0.36}},
	// 05 Jeff the Killer
	'JEF-01_Base': {face: {x: 0.52, y: 0.33}},
	'JEF-02_Outburst': {face: {x: 0.5, y: 0.34}},
	'JEF-03_Bored': {face: {x: 0.56, y: 0.33}},
	'JEF-04_Interview': {face: {x: 0.48, y: 0.35}, interview: true},
	// 06 John Kramer: extras sit on the right, so the resting frame is tighter and anchored left.
	'JIG-01_Base': {face: {x: 0.5, y: 0.3}, base: 1.12, anchor: {x: 0.22, y: 0.3}},
	'JIG-02_Speech': {face: {x: 0.5, y: 0.32}, base: 1.13, anchor: {x: 0.2, y: 0.3}},
	'JIG-03_Cake': {face: {x: 0.47, y: 0.3}, base: 1.06, anchor: {x: 0.2, y: 0.45}},
	'JIG-04_Interview': {face: {x: 0.52, y: 0.28}, interview: true},
	// 07 Squidward
	'SQUID-01_Base': {face: {x: 0.5, y: 0.38}},
	'SQUID-02_Outrage': {face: {x: 0.5, y: 0.4}, base: 1.07, anchor: {x: 0.5, y: 0.3}},
	'SQUID-03_Phone': {face: {x: 0.47, y: 0.46}},
	'SQUID-04_Interview': {face: {x: 0.47, y: 0.4}, interview: true},
	// 08 Laughing Jack
	'JACK-01_Base': {face: {x: 0.5, y: 0.37}},
	'JACK-02_Hand_Raised': {face: {x: 0.45, y: 0.3}},
	'JACK-03_Laughing': {face: {x: 0.72, y: 0.38}},
	// 09 Bigfoot
	'BIG-01_Base': {face: {x: 0.5, y: 0.28}},
	'BIG-02_Closeup': {face: {x: 0.47, y: 0.38}},
	'BIG-03_Interview': {face: {x: 0.5, y: 0.27}, interview: true},
	'BIG-04_Thank_You': {face: {x: 0.49, y: 0.37}},
	// 10 Nessie (always seen through the video call)
	'NES-01_Base': {face: {x: 0.58, y: 0.5}, webcam: true},
	'NES-02_Closeup': {face: {x: 0.55, y: 0.5}, webcam: true},
	'NES-03_Boat': {face: {x: 0.36, y: 0.5}, webcam: true}, // between the boat and her head
	'NES-04_Dusk': {face: {x: 0.58, y: 0.5}, webcam: true},
	// Silent characters
	'SIL-01_Seated': {face: {x: 0.5, y: 0.2}}, // Slender Man
	'SIL-02_Seated': {face: {x: 0.36, y: 0.24}}, // Jason
	'SIL-03_Waving': {face: {x: 0.46, y: 0.3}}, // Art, hand at (0.30, 0.13)
	'SIL-04_Note': {face: {x: 0.58, y: 0.5}}, // Art, note at (0.67, 0.74)
	'SIL-05_Hand_Raised': {face: {x: 0.4, y: 0.36}}, // Huggy, hand at (0.53, 0.17)
	'SIL-06_Pastries': {face: {x: 0.45, y: 0.52}}, // Tails Doll
};

export const framingFor = (key: string): Framing => {
	const f = FRAMING[key];
	if (!f) {
		throw new Error(`No framing entry for image ${key} (src/direction/framing.ts)`);
	}
	return f;
};
