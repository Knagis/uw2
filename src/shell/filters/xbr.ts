// The filter xBR, level 2, by Hyllian, written again after his shaders in libretro/slang-shaders (b928704). It has some of the ideas of the SABR shader (thanks to Joshua Street). MIT license: see
// the shaders.
import { BEGINS, MIT } from "./shaders.ts";

const XBR = `
/* xBR, level 2: Copyright (C) 2011-2022 Hyllian. MIT license: */
${MIT}
float dist(vec3 a, vec3 b) {
    return dot(abs(a - b), LUMA);
}
vec4 dist4(mat4x3 a, mat4x3 b) {
    return vec4(dist(a[0], b[0]), dist(a[1], b[1]), dist(a[2], b[2]), dist(a[3], b[3]));
}
`;
/**
 * The first half of xBR: where an edge goes through the corners of a pixel. Each vector has the four corners: right below, right above, left above, left below. What comes out are 4 bits for each: an edge
 * of 45 degrees, a flat one, a steep one, one that only touches the corner; and which neighbour's colour lies behind it. The pixels are
 *       A1 B1 C1
 *    A0  A  B  C C4
 *    D0  D  E  F F4
 *    G0  G  H  I I4
 *       G5 H5 I5
 */
export const XBR_EDGES = `${BEGINS}
const vec3 LUMA = vec3(0.299, 0.587, 0.114);
${XBR}
vec4 eq(mat4x3 a, mat4x3 b) {
    return step(dist4(a, b), vec4(0.26));
}
vec4 neq(mat4x3 a, mat4x3 b) {
    return 1.0 - eq(a, b);
}
vec4 differ(mat4x3 a, mat4x3 b) {
    return vec4(a[0] != b[0], a[1] != b[1], a[2] != b[2], a[3] != b[3]);
}
vec4 weighted(mat4x3 a, mat4x3 b, mat4x3 c, mat4x3 d, mat4x3 e, mat4x3 f, mat4x3 g, mat4x3 h) {
    return dist4(a, b) + dist4(a, c) + dist4(d, e) + dist4(d, f) - dist4(c, e) - dist4(b, f) + 4.0 * dist4(g, h);
}
void main() {
    ivec2 here = ivec2(gl_FragCoord.xy);
#define near(x, y) at(here + ivec2(x, y))
    vec3 A1 = near(-1, -2), B1 = near(0, -2), C1 = near(1, -2), A = near(-1, -1), B = near(0, -1), C = near(1, -1), D = near(-1, 0), E = near(0, 0), F = near(1, 0);
    vec3 G = near(-1, 1), H = near(0, 1), I = near(1, 1), G5 = near(-1, 2), H5 = near(0, 2), I5 = near(1, 2);
    vec3 A0 = near(-2, -1), D0 = near(-2, 0), G0 = near(-2, 1), C4 = near(2, -1), F4 = near(2, 0), I4 = near(2, 1);
    mat4x3 b = mat4x3(B, D, H, F), c = mat4x3(C, A, G, I), d = mat4x3(D, H, F, B), e = mat4x3(E, E, E, E), f = mat4x3(F, B, D, H), g = mat4x3(G, I, C, A), h = mat4x3(H, F, B, D), i = mat4x3(I, C, A, G);
    mat4x3 i4 = mat4x3(I4, C1, A0, G5), i5 = mat4x3(I5, C4, A1, G0), h5 = mat4x3(H5, F4, B1, D0), f4 = mat4x3(F4, B1, D0, H5);

    vec4 may = differ(e, f) * differ(e, h);
    vec4 mayRound = clamp(may * (neq(f, b) * neq(f, c) + neq(h, d) * neq(h, g) + eq(e, i) * (neq(f, f4) * neq(f, i4) + neq(h, h5) * neq(h, i5)) + eq(e, g) + eq(e, c)), 0.0, 1.0);
    vec4 along = weighted(e, c, g, i, h5, f4, h, f), across = weighted(h, d, i5, f, i4, b, e, i);
    vec4 fg = dist4(f, g), hc = dist4(h, c);
    vec4 touches = step(along, across) * may;
    vec4 slanted = vec4(lessThan(4.25 * along, across)) * mayRound * (1.0 - touches.yzwx * touches.wxyz);
    vec4 flat_ = step(2.4 * fg, hc) * differ(e, g) * differ(d, g) * slanted * (1.0 - touches.yzwx) * eq(e, c);
    vec4 steep = step(2.4 * hc, fg) * differ(e, c) * differ(b, c) * slanted * (1.0 - touches.wxyz) * eq(e, g);
    vec4 behind = step(dist4(e, f), dist4(e, h));

    const vec4 BITS = vec4(1, 2, 4, 8);
    color = vec4(dot(slanted, BITS), dot(flat_, BITS), dot(steep, BITS) + 16.0 * dot(behind, BITS), dot(touches, BITS)) / 255.0;
}`;

/** The second half: three times as large, with what lies behind an edge in the colour of the neighbour there. */
export const XBR_PICTURE = `${BEGINS}
uniform sampler2D before;
const vec3 LUMA = vec3(0.2627, 0.6780, 0.0593);
${XBR}
vec4 bits(uint word, int from) {
    return vec4(uvec4(word) >> (uvec4(0, 1, 2, 3) + uint(from)) & 1u);
}
vec3 farther(vec3 from, vec3 a, vec3 b) {
    return mix(a, b, step(dist(from, a), dist(from, b)));
}
void main() {
    vec2 place = gl_FragCoord.xy / 3.0, in_pixel = fract(place);
    ivec2 here = ivec2(floor(place));
    vec3 B = at(here - ivec2(0, 1)), D = at(here - ivec2(1, 0)), E = at(here), F = at(here + ivec2(1, 0)), H = at(here + ivec2(0, 1));
    float x = in_pixel.x, y = in_pixel.y;

    const float SOFT = 2.0 / 3.0; // the width of an edge
    const vec4 STEEP = vec4(0.5, 1, 0.5, 1) * SOFT, TO = vec4(1.5, 0.5, -0.5, 0.5), SIDE = vec4(1, -1, -1, 1);
    vec4 line = SIDE * y + vec4(1, 1, -1, -1) * x;
    uvec4 found = uvec4(texelFetch(before, here, 0) * 255.0 + 0.5);
    vec4 slanted = bits(found.x, 0) * clamp(0.5 + (line - TO) / SOFT, 0.0, 1.0);
    vec4 touches = bits(found.w, 0) * clamp(0.5 + (line - TO - 0.25) / SOFT, 0.0, 1.0);
    vec4 flat_ = bits(found.y, 0) * clamp(0.5 + (SIDE * y + vec4(0.5, 2, -0.5, -2) * x - vec4(1, 1, -0.5, 0)) / STEEP, 0.0, 1.0);
    vec4 steep = bits(found.z, 0) * clamp(0.5 + (SIDE * y + vec4(2, 0.5, -2, -0.5) * x - vec4(2, 0, -1, 0.5)) / STEEP.yxwz, 0.0, 1.0);
    vec4 share = max(max(flat_, steep), max(slanted, touches)), behind = bits(found.z, 4);

    vec3 one = farther(E, mix(E, mix(H, F, behind.x), share.x), mix(E, mix(B, D, behind.z), share.z));
    vec3 other = farther(E, mix(E, mix(F, B, behind.y), share.y), mix(E, mix(D, H, behind.w), share.w));
    color = vec4(farther(E, one, other), 1);
}`;
