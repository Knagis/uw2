// The filter hq4x by Maxim Stepin, as shaders by Cameron Zemek and Jules Blok, written again after those in libretro/slang-shaders (b928704). Everything in this folder has their licence, LGPL 2.1 or
// later: see README.md.
import { BEGINS } from "../shaders.ts";

const LICENCE = `/*
hq4x: Copyright (C) 2003 Maxim Stepin, Copyright (C) 2010 Cameron Zemek, Copyright (C) 2014 Jules Blok
This program is free software; you can redistribute it and/or modify it under the terms of the GNU Lesser General Public License as published by the Free Software Foundation; either version 2.1 of the
License, or (at your option) any later version. This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
FOR A PARTICULAR PURPOSE. See the GNU Lesser General Public License for more details: https://www.gnu.org/licenses/old-licenses/lgpl-2.1.html
*/`;

/** The first half: which of the eight pixels around each one look different from it (x), and which of the four beside it from each other (y). */
export const HQ4X_PATTERNS = `${BEGINS}
${LICENCE}
const mat3 YUV = mat3(0.299, -0.169, 0.5, 0.587, -0.331, -0.419, 0.114, 0.5, -0.081);
vec3 near(int x, int y) {
    return YUV * at(ivec2(gl_FragCoord.xy) + ivec2(x, y));
}
float differ(vec3 a, vec3 b) {
    return any(greaterThan(abs(a - b), vec3(48, 7, 6) / 255.0)) ? 1.0 : 0.0;
}
void main() {
    vec3 up = near(0, -1), left = near(-1, 0), here = near(0, 0), right = near(1, 0), down = near(0, 1);
    float around = dot(vec3(differ(here, near(-1, -1)), differ(here, up), differ(here, near(1, -1))), vec3(1, 2, 4)) + dot(vec2(differ(here, left), differ(here, right)), vec2(8, 16))
        + dot(vec3(differ(here, near(-1, 1)), differ(here, down), differ(here, near(1, 1))), vec3(32, 64, 128));
    float beside = dot(vec4(differ(left, up), differ(up, right), differ(down, left), differ(right, down)), vec4(1, 2, 4, 8));
    color = vec4(vec2(around, beside) / 255.0, 0, 1);
}`;

/** The second half: four times as large. The table (hq4x.png) says for each pattern and each of the 16 pixels that come out how much there is of the pixel itself and of its three neighbours on that side. */
export const HQ4X_PICTURE = `${BEGINS}
${LICENCE}
uniform sampler2D before;
uniform sampler2D table;
void main() {
    ivec2 out_ = ivec2(gl_FragCoord.xy), here = out_ >> 2, part = out_ & 3, side = ivec2(part.x < 2 ? -1 : 1, part.y < 2 ? -1 : 1);
    ivec2 pattern = ivec2(texelFetch(before, here, 0).xy * 255.0 + 0.5);
    vec4 share = texelFetch(table, ivec2(pattern.x, 16 * pattern.y + 4 * part.y + part.x), 0);
    share /= share.r + share.g + share.b + share.a;
    color = vec4(at(here) * share.r + at(here + side) * share.g + at(here + ivec2(side.x, 0)) * share.b + at(here + ivec2(0, side.y)) * share.a, 1);
}`;

/** The table, 256 x 256. */
export async function hq4xTable(): Promise<ImageBitmap> {
    const file = await fetch(new URL("./hq4x.png", import.meta.url));
    if (!file.ok) {
        throw new Error(`hq4x.png: ${file.status}`);
    }
    return createImageBitmap(await file.blob(), { premultiplyAlpha: "none", colorSpaceConversion: "none" }); // its alpha is a number like the other three
}
