// Hebrew typography helpers: RTL blocks, and isolation of numbers / Latin runs inside Hebrew text.
import React from 'react';

export const FONT_SANS = "'Heebo', sans-serif";
export const FONT_HAND = "'Gveret Levin', 'Heebo', cursive";

/** Safe margins: 6 % of the 1920x1080 frame. */
export const SAFE_X = Math.round(1920 * 0.06);
export const SAFE_Y = Math.round(1080 * 0.06);

export const rtl: React.CSSProperties = {
	direction: 'rtl',
	unicodeBidi: 'isolate',
	fontFamily: FONT_SANS,
	fontKerning: 'normal',
	textRendering: 'geometricPrecision',
};

/** A left-to-right run (numbers, Latin names) isolated inside right-to-left text. */
export const Ltr: React.FC<{children: React.ReactNode; style?: React.CSSProperties}> = ({
	children,
	style,
}) => (
	<bdi dir="ltr" style={{unicodeBidi: 'isolate', direction: 'ltr', ...style}}>
		{children}
	</bdi>
);

/** A Hebrew run isolated from its neighbours (used around the "•" separators). */
export const Heb: React.FC<{children: React.ReactNode; style?: React.CSSProperties}> = ({
	children,
	style,
}) => (
	<bdi dir="rtl" style={{unicodeBidi: 'isolate', direction: 'rtl', ...style}}>
		{children}
	</bdi>
);
