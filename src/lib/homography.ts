// Perspective mapping of a flat w x h element onto four points (CSS matrix3d).
// Used to put the slides on the projector screens in the photographs.

export type Quad = [
	topLeft: [number, number],
	topRight: [number, number],
	bottomRight: [number, number],
	bottomLeft: [number, number],
];

const solve = (A: number[][], b: number[]): number[] => {
	// Gaussian elimination with partial pivoting (8x8)
	const n = b.length;
	const M = A.map((row, i) => [...row, b[i]]);
	for (let col = 0; col < n; col++) {
		let pivot = col;
		for (let r = col + 1; r < n; r++) {
			if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) {
				pivot = r;
			}
		}
		[M[col], M[pivot]] = [M[pivot], M[col]];
		const div = M[col][col];
		if (Math.abs(div) < 1e-12) {
			throw new Error('Degenerate quad: cannot compute the perspective transform');
		}
		for (let c = col; c <= n; c++) {
			M[col][c] /= div;
		}
		for (let r = 0; r < n; r++) {
			if (r === col) {
				continue;
			}
			const factor = M[r][col];
			for (let c = col; c <= n; c++) {
				M[r][c] -= factor * M[col][c];
			}
		}
	}
	return M.map((row) => row[n]);
};

/**
 * CSS transform that maps the element's own box (0,0)-(w,h) onto `quad` (px, in the coordinate
 * space of the element's offset parent). Use with `transform-origin: 0 0`.
 */
export const quadToMatrix3d = (w: number, h: number, quad: Quad): string => {
	const src: [number, number][] = [
		[0, 0],
		[w, 0],
		[w, h],
		[0, h],
	];
	const A: number[][] = [];
	const b: number[] = [];
	for (let i = 0; i < 4; i++) {
		const [x, y] = src[i];
		const [u, v] = quad[i];
		A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
		b.push(u);
		A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
		b.push(v);
	}
	const [a, b2, c, d, e, f, g, h2] = solve(A, b);
	// column-major 4x4
	const m = [a, d, 0, g, b2, e, 0, h2, 0, 0, 1, 0, c, f, 0, 1];
	return `matrix3d(${m.map((v) => Number(v.toFixed(10))).join(',')})`;
};

/** Scale a quad measured in source-image pixels (1536x864) to stage pixels (1920x1080). */
export const scaleQuad = (quad: Quad, factor: number): Quad =>
	quad.map(([x, y]) => [x * factor, y * factor]) as Quad;
