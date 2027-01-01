// The filter MMPX by Morgan McGuire and Mara Gagiu (https://casual-effects.com/research/McGuire2021PixelArt/), written again after hunterk's shader in libretro/slang-shaders (b928704). MIT license:
// see the shader.
import { BEGINS, MIT } from "./shaders.ts";

/**
 * Twice as large. It rounds off corners and the steps of slanted lines, with the colours that are there. Letters as in the paper: A to I are the 3 x 3 pixels around this one (E); P, Q, R, S are two
 * above, left, right, below; J, K, L, M the four pixels that come out. Ours: where there is only `water` around a pixel, it stays as it is, because the specks of the sea would become bold strokes.
 */
export const MMPX = `${BEGINS}
/* MMPX: Copyright 2020 Morgan McGuire & Mara Gagiu, https://casual-effects.com/research/McGuire2021PixelArt/. MIT license: */
${MIT}
uniform int water[3]; // colours of the sea; -1: none
int near(ivec2 middle, int x, int y) {
    ivec3 c = ivec3(at(middle + ivec2(x, y)) * 255.0 + 0.5);
    return c.r << 16 | c.g << 8 | c.b;
}
float luma(int c) {
    return dot(vec3(c >> 16, c >> 8 & 255, c & 255), vec3(0.2126, 0.7152, 0.0722));
}
bool all2(int c, int a, int b) { return c == a && c == b; }
bool all3(int c, int a, int b, int d) { return c == a && c == b && c == d; }
bool all4(int c, int a, int b, int d, int e) { return c == a && c == b && c == d && c == e; }
bool any3(int c, int a, int b, int d) { return c == a || c == b || c == d; }
bool none2(int c, int a, int b) { return c != a && c != b; }
bool none4(int c, int a, int b, int d, int e) { return c != a && c != b && c != d && c != e; }
bool isWater(int c) { return c == water[0] || c == water[1] || c == water[2]; }

void main() {
    ivec2 here = ivec2(gl_FragCoord.xy), e = here >> 1;
#define near(x, y) near(e, x, y)
    int E = near(0, 0);
    int A = near(-1, -1), B = near(0, -1), C = near(1, -1), D = near(-1, 0), F = near(1, 0), G = near(-1, 1), H = near(0, 1), I = near(1, 1);
    color = vec4(at(e), 1);
    if (all4(E, A, B, C, D) && all4(E, F, G, H, I)) {
        return;
    }
    if (isWater(E) && isWater(A) && isWater(B) && isWater(C) && isWater(D) && isWater(F) && isWater(G) && isWater(H) && isWater(I)) {
        return;
    }
    int P = near(0, -2), Q = near(-2, 0), R = near(2, 0), S = near(0, 2);
    int J = E, K = E, L = E, M = E;
    float Bl = luma(B), Dl = luma(D), El = luma(E), Fl = luma(F), Hl = luma(H);

    // rounds corners and fills in slopes of 1:1, but keeps right angles, and bumps of one pixel
    if (D == B && D != H && D != F && (El >= Dl || E == A) && any3(E, A, C, G) && (El < Dl || A != D || E != P || E != Q)) { J = D; }
    if (B == F && B != D && B != H && (El >= Bl || E == C) && any3(E, A, C, I) && (El < Bl || C != B || E != P || E != R)) { K = B; }
    if (H == D && H != F && H != B && (El >= Hl || E == G) && any3(E, A, G, I) && (El < Hl || G != H || E != S || E != Q)) { L = H; }
    if (F == H && F != B && F != D && (El >= Fl || E == I) && any3(E, C, G, I) && (El < Fl || I != H || E != R || E != S)) { M = F; }

    // lines that cross, not at the edge of a dithering
    if (E != F && all4(E, C, I, D, Q) && all2(F, B, H) && F != near(3, 0)) { K = M = F; }
    if (E != D && all4(E, A, G, F, R) && all2(D, B, H) && D != near(-3, 0)) { J = L = D; }
    if (E != H && all4(E, G, I, B, P) && all2(H, D, F) && H != near(0, 3)) { L = M = H; }
    if (E != B && all4(E, A, C, H, S) && all2(B, D, F) && B != near(0, -3)) { J = K = B; }

    // the tips of bright triangles on a dark ground
    if (Bl < El && all4(E, G, H, I, S) && none4(E, A, D, C, F)) { J = K = B; }
    if (Hl < El && all4(E, A, B, C, P) && none4(E, D, G, I, F)) { L = M = H; }
    if (Fl < El && all4(E, A, D, G, Q) && none4(E, B, C, I, H)) { K = M = F; }
    if (Dl < El && all4(E, C, F, I, R) && none4(E, B, A, G, H)) { J = L = D; }

    // slopes of 2:1 and 1:2
    if (H != B) {
        if (H != A && H != E && H != C) {
            if (all3(H, G, F, R) && none2(H, D, near(2, -1))) { L = M; }
            if (all3(H, I, D, Q) && none2(H, F, near(-2, -1))) { M = L; }
        }
        if (B != I && B != G && B != E) {
            if (all3(B, A, F, R) && none2(B, D, near(2, 1))) { J = K; }
            if (all3(B, C, D, Q) && none2(B, F, near(-2, 1))) { K = J; }
        }
    }
    if (F != D) {
        if (D != I && D != E && D != C) {
            if (all3(D, A, H, S) && none2(D, B, near(1, 2))) { J = L; }
            if (all3(D, G, B, P) && none2(D, H, near(1, -2))) { L = J; }
        }
        if (F != E && F != A && F != G) {
            if (all3(F, C, H, S) && none2(F, B, near(-1, 2))) { K = M; }
            if (all3(F, I, B, P) && none2(F, H, near(-1, -2))) { M = K; }
        }
    }
    int c = (here.y & 1) == 0 ? ((here.x & 1) == 0 ? J : K) : ((here.x & 1) == 0 ? L : M);
    color = vec4(vec3(c >> 16, c >> 8 & 255, c & 255) / 255.0, 1);
}`;
