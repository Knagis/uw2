// The colours of the game's pictures for the page.

/** The 16 colours as an ImageData keeps them, one number for each: alpha, blue, green, red from the highest byte on. */
export function rgbaColors(palette: Uint8Array): Uint32Array {
    const colors = new Uint32Array(16);
    for (let i = 0; i < 16; i++) {
        const [red, green, blue] = [0, 1, 2].map((part) => to8Bits(palette[3 * i + part]!));
        colors[i] = 0xFF000000 | (blue! << 16) | (green! << 8) | red!;
    }
    return colors;
}

/** A colour of the picture as the canvas takes it. */
export const cssColor = (palette: Uint8Array, color: number): string => `rgb(${[0, 1, 2].map((part) => to8Bits(palette[3 * color + part]!)).join(" ")})`;

/** A level of the VGA (0..63) as the same brightness from 0 to 255. */
export const to8Bits = (level: number): number => (level << 2) | (level >> 4);
