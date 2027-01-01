// What the filters for the picture have in common, and how a picture of any size gets onto the canvas (WebGL 2): decomp repo, docs/port/upscaling.md.

/** The licence of MMPX and xBR. It stands in their shaders, so that it is also in the page that webpack makes. */
export const MIT = `/*
Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject
to the following conditions:
The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN
NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
*/`;

/** Row 0 of every texture is the top one. */
export const BEGINS = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D source;
out vec4 color;
vec3 at(ivec2 place) {
    return texelFetch(source, clamp(place, ivec2(0), textureSize(source, 0) - 1), 0).rgb;
}
`;

/** The place of this pixel of the canvas in the source, and how much of the source it covers. */
const ON_CANVAS = `
uniform vec2 canvas;
vec2 width() {
    return vec2(textureSize(source, 0)) / canvas;
}
vec2 place() {
    return vec2(gl_FragCoord.x, canvas.y - gl_FragCoord.y) * width();
}
`;

/**
 * Pixel AA by fishku, in the public domain (CC0). Every pixel of the source gets the same width on the canvas. Where the edge between two of them falls into a pixel of the screen, that mixes them, as the light would mix. If the size is a whole
 * number, nothing is mixed. On a canvas that is smaller than the source each pixel is the average of what it covers.
 */
export const EVEN_SQUARES = `${BEGINS}${ON_CANVAS}
vec3 light(ivec2 place) {
    return pow(at(place), vec3(2.2));
}
void main() {
    vec2 w = width(), middle = place();
    vec3 sum = vec3(0);
    if (max(w.x, w.y) <= 1.0) {
        vec2 first = floor(middle - 0.5), beyond = middle - first - 1.0; // the edge between the two nearest ones
        vec2 second = clamp(0.5 + beyond * inversesqrt(w * w / 2.25 + 20.0 / 9.0 * beyond * beyond), 0.0, 1.0); // one and a half times as sharp as the edge would be
        ivec2 i = ivec2(first);
        sum = mix(mix(light(i), light(i + ivec2(1, 0)), second.x), mix(light(i + ivec2(0, 1)), light(i + 1), second.x), second.y);
    } else {
        vec2 from = middle - w / 2.0, to = middle + w / 2.0;
        ivec2 first = ivec2(floor(from)), last = min(ivec2(ceil(to)), first + 8);
        for (int y = first.y; y < last.y; y++) {
            for (int x = first.x; x < last.x; x++) {
                vec2 share = max(min(to, vec2(x + 1, y + 1)) - max(from, vec2(x, y)), 0.0) / w;
                sum += light(ivec2(x, y)) * share.x * share.y;
            }
        }
    }
    color = vec4(pow(sum, vec3(1.0 / 2.2)), 1);
}`;

/** Smooth between the pixels, by the family of curves of Mitchell and Netravali. */
export const SMOOTH = `${BEGINS}${ON_CANVAS}
uniform vec2 curve; // their B and C
vec4 weights(float x) { // of the four nearest pixels; x: from the second one to here
    float b = curve.x, c = curve.y;
    vec4 d = vec4(1.0 + x, x, 1.0 - x, 2.0 - x), d2 = d * d, d3 = d2 * d;
    vec4 near = (12.0 - 9.0 * b - 6.0 * c) * d3 + (-18.0 + 12.0 * b + 6.0 * c) * d2 + 6.0 - 2.0 * b;
    vec4 far = (-b - 6.0 * c) * d3 + (6.0 * b + 30.0 * c) * d2 + (-12.0 * b - 48.0 * c) * d + 8.0 * b + 24.0 * c;
    vec4 all = vec4(far.x, near.y, near.z, far.w);
    return all / (all.x + all.y + all.z + all.w);
}
void main() {
    vec2 from = place() - 0.5, first = floor(from);
    vec4 across = weights(from.x - first.x), down = weights(from.y - first.y);
    ivec2 i = ivec2(first);
    vec3 sum = vec3(0);
    for (int y = 0; y < 4; y++) {
        for (int x = 0; x < 4; x++) {
            sum += at(i + ivec2(x - 1, y - 1)) * across[x] * down[y];
        }
    }
    color = vec4(sum, 1);
}`;
