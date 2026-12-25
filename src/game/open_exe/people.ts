// The intro's people: scenes 3 to 10, João, Catalina, Otto, Ernst, Pietro, Ali, the three women and the two men (decomp repo, docs/re/open_end.md
// section 3). Each shows something moving in the dark first (a star, a pistol, shooting stars, a quill, a coin, a dagger, twinkling stars, glowing eyes), then the portrait with a
// text panel of part 15 and, but for the two men, eyes that blink.
import { OG, og } from "../gen/open_globals.ts";
import { gfx_clear_screen } from "../kl/gfx/fill.ts";
import { gfx_put_planar_far_open } from "../kl/gfx/planar.ts";
import { int_abs } from "../kl/math.ts";
import { mem_get_seg } from "../kl/mem/mem.ts";
import { idiv16, imul16, irem16, mul16, s16, shl16, shr16, u16, u8, urem16 } from "../x86/int.ts";
import {
    FIRST_DITHER, gfx_clear_3planes, gfx_clear_plane3, gfx_get_planes, gfx_put_plane, gfx_text_panel_step, op_blit_dissolve,
} from "./blit.ts";
import { op_poll_skip, timer_add } from "./input.ts";
import { op_fade_out_clear, pal_fade_step_open } from "./palette.ts";
import { load_part, unpack } from "./parts.ts";

/** A rectangle on the screen: x and w count columns of 8 pixels. */
interface Place {
    readonly x: u16;
    readonly y: u16;
    readonly w: u16;
    readonly h: u16;
}

/** Where a moving picture was drawn last, so that the next frame can clear it first. */
interface Last {
    x: u16;
    y: u16;
}

/** gfx_put_plane writes into plane 3 alone with this. */
const PLANE3 = 0xE000;
/** Where every hero's portrait is. */
const PORTRAIT: Place = { x: 0x0B, y: 0x30, w: 0x3A, h: 0x118 };

/** The bytes of a planar picture of this size: 4 for 8 pixels. */
const picture_bytes = (at: Place): u16 => shl16(mul16(at.w, at.h), 2);
/** The same in paragraphs of 16 bytes: how far apart pictures of this size are unpacked. */
const picture_paras = (at: Place): u16 => shr16(mul16(at.w, at.h), 2);

/** Draws the picture in buffer `picture`. */
function put(picture: u16, at: Place): void {
    gfx_put_planar_far_open(at.x, at.y, at.w, at.h, 0, 0, mem_get_seg(s16(picture)));
}

/** A planar picture in buffer `picture` appears plane by plane. */
function dissolve(picture: u16, at: Place): void {
    op_blit_dissolve(at.x, at.y, at.w, mem_get_seg(s16(picture)), at.h);
}

/** Fades a tick a step until the palette is there. */
function fade_to(palette: u16): void {
    while (pal_fade_step_open(palette) !== 0) {
        // each step waits
    }
}

/** Waits until the countdown is over; whether the scene goes on (no key skipped the rest). */
function go_on(): boolean {
    op_poll_skip();
    return og.skip === 0;
}

/** Frames of a portrait, 2 ticks each; the text panel appears in the first ones. */
const PORTRAIT_FRAMES = 90, PANEL_STEPS = 8;
/** A hero's eyes blink when (frame + 40) mod 50 is below 5: at frames 10 and 60, with eye pictures 0, 1, 2, 1, 0 (open, half, shut). */
const BLINK_PHASE = 40, BLINK_PERIOD = 50, BLINK_FRAMES = 5;

/** Eyes that blink when (frame + phase) mod period is below 5: three pictures of the size of `at`, one after the other at `seg`:0. */
interface Eyes {
    readonly at: Place;
    readonly seg: u16;
    readonly phase: u16;
    readonly period: u16;
}

/** A hero's eyes, which blink at frames 10 and 60 of the portrait's 90. */
const hero_eyes = (at: Place, seg: u16): Eyes => ({ at, seg, phase: BLINK_PHASE, period: BLINK_PERIOD });

/**
 * The text panel (part 15, unpacked to g_pic_buf2) appears over the first eight of so many frames of 2 ticks, while the eyes blink. Whether the scene
 * goes on.
 */
function panel_and_blinks(panel: Place, frames: u16, ...all_eyes: Eyes[]): boolean {
    for (let frame: u16 = 0; frame < frames; frame++) {
        timer_add(2);
        if (frame < PANEL_STEPS) {
            gfx_text_panel_step(panel.x, panel.y, panel.w, panel.h, 0, mem_get_seg(s16(og.pic_buf2)), 0);
        }
        for (const eyes of all_eyes) {
            const phase = urem16(frame + eyes.phase, eyes.period);
            if (phase < BLINK_FRAMES) {
                const shut = u16(2 - int_abs(s16(phase - 2)));
                gfx_put_planar_far_open(eyes.at.x, eyes.at.y, eyes.at.w, eyes.at.h, 0, u16(mul16(shut, picture_bytes(eyes.at))), eyes.seg);
            }
        }
        if (!go_on()) {
            return false;
        }
    }
    return true;
}

/** João's star: 5 pictures of 4 x 32, after the text panel in g_pic_buf2; then 3 of his eyes. In paragraphs. */
const STAR: Place = { x: 0x2A, y: 0x88, w: 4, h: 0x20 }, STARS_AT = 0x618, STAR_PARAS = 0x20, JOAO_EYES_AT = 0x6B8, JOAO_EYE_PARAS = 0x18;
const STAR_FALL = 8, STAR_TWINKLE = 0x20;

/**
 * Scene 3: a star falls in the dark and twinkles (part 5), João's portrait appears (part 12) with his text panel (15:8), blinks, and the panel gives way to
 * the picture under it again, with him turned to the front.
 * @addr OPEN:0000:5890
 */
export function open_scene_joao(): void {
    if (og.skip !== 0) {
        return;
    }
    fade_to(OG.pal_main);
    if (og.skip !== 0) {
        return;
    }
    timer_add(60);
    load_part(og.part_buf1, 5);
    for (let i: u16 = 0; i < 5; i++) {
        unpack(og.part_buf1, i, og.pic_buf2, u16(STARS_AT + mul16(i, STAR_PARAS)));
    }
    load_part(og.part_buf0, 12);
    for (let i: u16 = 0; i < 3; i++) {
        unpack(og.part_buf0, u16(i + 1), og.pic_buf2, u16(JOAO_EYES_AT + mul16(i, JOAO_EYE_PARAS)));
    }
    if (!go_on()) {
        return;
    }
    const stars = u16(mem_get_seg(s16(og.pic_buf2)) + STARS_AT);
    const last: Last = { x: 0, y: 0 };
    const star = (x: u16, y: u16, frame: u16): void => {
        gfx_clear_3planes(last.x, last.y, STAR.w, STAR.h);
        gfx_put_planar_far_open(x, y, STAR.w, STAR.h, 0, shl16(og.joao_star_frames(frame), 9), stars);
        last.x = x;
        last.y = y;
    };
    for (let i: u16 = 0; i < STAR_FALL; i++) {
        timer_add(2);
        star(og.joao_star_x(i), og.joao_star_y(i), i);
        if (!go_on()) {
            return;
        }
    }
    for (let i: u16 = 0; i < STAR_TWINKLE; i++) {
        timer_add(2);
        star(STAR.x, STAR.y, i & 7);
        if (!go_on()) {
            return;
        }
    }
    timer_add(2);
    if (!go_on()) {
        return;
    }
    timer_add(2);
    gfx_clear_3planes(STAR.x, STAR.y, STAR.w, STAR.h);
    if (!go_on()) {
        return;
    }
    unpack(og.part_buf0, 0, og.pic_buf0);
    dissolve(og.pic_buf0, PORTRAIT);
    timer_add(2);
    const panel: Place = { x: 6, y: 0x40, w: 0x1E, h: 0xD0 };
    gfx_get_planes(panel.x, panel.y, panel.w, panel.h, 0, mem_get_seg(s16(og.pic_buf0)));
    gfx_text_panel_step(0, 0, 0, 0, 0, 0, FIRST_DITHER);
    const eyes = u16(mem_get_seg(s16(og.pic_buf2)) + JOAO_EYES_AT);
    if (!go_on()) {
        return;
    }
    unpack(og.part_buf2, 8, og.pic_buf2);
    if (!panel_and_blinks(panel, PORTRAIT_FRAMES, hero_eyes({ x: 0x2E, y: 0x78, w: 6, h: 0x10 }, eyes))) {
        return;
    }
    timer_add(0x21C);
    unpack(og.part_buf0, 4, og.pic_buf2);
    if (!go_on()) {
        return;
    }
    dissolve(og.pic_buf0, panel);
    dissolve(og.pic_buf2, { x: 0x26, y: 0x48, w: 0x14, h: 0x90 });
    timer_add(60);
    op_poll_skip();
}

/** Catalina's pistol: three pictures of 0x15 x 0xA8, the first in colour, then two with a silhouette in each plane; and where it comes to rest. */
const CATALINA_PISTOL: Place = { x: 0x15, y: 0x38, w: 0x15, h: 0xA8 }, CATALINA_PISTOL_PARAS = 0x372, CATALINA_PISTOL_BYTES = 0x3720;
const CATALINA_SPINS = 0x19, CATALINA_FLIES = 12, CATALINA_LANDS = 4;

/** Frame n of Catalina's pistol, 8 in a round: planes 0 to 3 of picture 1, then of picture 2. Where it is in g_pic_buf1. */
const catalina_pistol = (n: u16): u16 => u16(mul16((n & 7) < 4 ? 1 : 2, CATALINA_PISTOL_BYTES) + (n & 3));

/**
 * Scene 4: a pistol's white silhouette spins in the dark, flies down to the left and comes to rest (part 6, drawn into plane 3 alone), then shows its
 * colours; Catalina's portrait appears, she turns to the front, and her text panel (15:2) appears beside her; she blinks.
 * @addr OPEN:0000:5D32
 */
export function open_scene_catalina(): void {
    timer_add(60);
    load_part(og.part_buf0, 6);
    for (let i: u16 = 0; i < 3; i++) {
        unpack(og.part_buf0, i, og.pic_buf1, u16(mul16(i, CATALINA_PISTOL_PARAS)));
    }
    if (!go_on()) {
        return;
    }
    op_fade_out_clear();
    timer_add(60);
    fade_to(OG.pal_silhouette);
    if (og.skip !== 0) {
        return;
    }
    unpack(og.part_buf2, 2, og.pic_buf2);
    unpack(og.part_buf0, 3, og.pic_buf0);
    op_poll_skip(); // a key here doesn't stop the pistol
    const last: Last = { x: 0, y: 0 };
    const pistol = (x: u16, y: u16, frame: u16): void => {
        gfx_clear_plane3(last.x, last.y, CATALINA_PISTOL.w, CATALINA_PISTOL.h);
        gfx_put_plane(x, y, CATALINA_PISTOL.w, CATALINA_PISTOL.h, catalina_pistol(frame), mem_get_seg(s16(og.pic_buf1)), PLANE3);
        last.x = x;
        last.y = y;
    };
    for (let i: u16 = 0; i < CATALINA_SPINS; i++) {
        timer_add(2);
        pistol(0x26, 0x20, i);
        if (!go_on()) {
            return;
        }
    }
    for (let i: u16 = 0; i < CATALINA_FLIES; i++) {
        timer_add(2);
        pistol(og.catalina_pistol_x(i), og.catalina_pistol_y(i), u16(i + 1));
        if (!go_on()) {
            return;
        }
    }
    for (let i: u16 = 0; i < CATALINA_LANDS; i++) {
        timer_add(4);
        pistol(CATALINA_PISTOL.x, CATALINA_PISTOL.y, u16(i - 3));
        if (!go_on()) {
            return;
        }
    }
    timer_add(4);
    gfx_clear_plane3(last.x, last.y, CATALINA_PISTOL.w, CATALINA_PISTOL.h);
    put(og.pic_buf1, CATALINA_PISTOL);
    fade_to(OG.pal_main);
    if (!go_on()) {
        return;
    }
    dissolve(og.pic_buf0, PORTRAIT);
    timer_add(0x78);
    unpack(og.part_buf0, 4, og.pic_buf0);
    for (let i: u16 = 0; i < 3; i++) {
        unpack(og.part_buf0, u16(i + 5), og.pic_buf1, u16(mul16(i, 0x24)));
    }
    gfx_text_panel_step(0, 0, 0, 0, 0, 0, FIRST_DITHER);
    if (!go_on()) {
        return;
    }
    dissolve(og.pic_buf0, { x: 0x18, y: 0x30, w: 0x2A, h: 0xE8 });
    panel_and_blinks({ x: 6, y: 0x40, w: 0x24, h: 0xA8 }, PORTRAIT_FRAMES, hero_eyes({ x: 0x36, y: 0x78, w: 6, h: 0x18 }, mem_get_seg(s16(og.pic_buf1))));
}

/** Otto's shooting stars: the 5 pictures of João's star, drawn with OR; 7 of them, 25 frames. */
const SHOOTING_STAR = { w: 4, h: 0x20 } as const, SHOOTING_STARS = 7, SHOOTING_FRAMES = 0x19, SHOOTING_STAR_PARAS = 0x20;
/** From this frame on their trails fade in. */
const SILHOUETTE_FRAME = 12;
/** gfx_put_planar's mode for OR. */
const OR = 3;

/**
 * Scene 5: seven shooting stars rise (part 5), and their trails appear in white behind them (picture 5, drawn into plane 3 alone), then in colour;
 * Otto's portrait appears, his text panel (15:1) on the right, and he blinks.
 * @addr OPEN:0000:6209
 */
export function open_scene_otto(): void {
    timer_add(0x21C);
    load_part(og.part_buf1, 5);
    unpack(og.part_buf2, 1, og.pic_buf2);
    unpack(og.part_buf1, 5, og.pic_buf0);
    for (let i: u16 = 0; i < 5; i++) {
        unpack(og.part_buf1, i, og.pic_buf1, u16(mul16(i, SHOOTING_STAR_PARAS)));
    }
    if (!go_on()) {
        return;
    }
    op_fade_out_clear();
    gfx_clear_screen();
    gfx_put_plane(PORTRAIT.x, PORTRAIT.y, PORTRAIT.w, PORTRAIT.h, 0, mem_get_seg(s16(og.pic_buf0)), PLANE3);
    const x: s16[] = [], last: Last[] = [];
    for (let i: u16 = 0; i < SHOOTING_STARS; i++) {
        x.push(og.otto_star_start(i));
        last.push({ x: 0, y: 0 });
    }
    fade_to(OG.pal_main);
    if (og.skip !== 0 || !go_on()) {
        return;
    }
    for (let frame: u16 = 0; frame < SHOOTING_FRAMES; frame++) {
        timer_add(2);
        for (let i: u16 = 0; i < SHOOTING_STARS; i++) {
            gfx_clear_3planes(last[i]!.x, last[i]!.y, SHOOTING_STAR.w, SHOOTING_STAR.h);
            const x0 = og.otto_star_x0(i), x1 = og.otto_star_x1(i), y0 = og.otto_star_y0(i), y1 = og.otto_star_y1(i);
            if (x[i]! >= x0) {
                let y: s16;
                if (x[i]! < x1) {
                    y = s16(idiv16(s16(imul16(s16(x0 - x[i]!), s16(y0 - y1))), s16(x1 - x0)) + y0);
                } else {
                    x[i] = x1;
                    y = y1;
                }
                gfx_put_planar_far_open(u16(x[i]!), u16(y), SHOOTING_STAR.w, SHOOTING_STAR.h, OR, shl16(og.otto_star_frames(frame), 9), mem_get_seg(s16(og.pic_buf1)));
                last[i] = { x: u16(x[i]!), y: u16(y) };
            }
            x[i] = s16(x[i]! + 2);
        }
        if (frame >= SILHOUETTE_FRAME) {
            pal_fade_step_open(OG.pal_silhouette);
        }
        if (!go_on()) {
            return;
        }
    }
    timer_add(0x14);
    for (let i: u16 = 0; i < SHOOTING_STARS; i++) {
        gfx_clear_3planes(last[i]!.x, last[i]!.y, SHOOTING_STAR.w, SHOOTING_STAR.h);
    }
    put(og.pic_buf0, PORTRAIT);
    unpack(og.part_buf1, 6, og.pic_buf0);
    if (!go_on()) {
        return;
    }
    dissolve(og.pic_buf0, PORTRAIT);
    timer_add(0x78);
    fade_to(OG.pal_main);
    if (og.skip !== 0) {
        return;
    }
    unpack(og.part_buf1, 7, og.pic_buf0);
    for (let i: u16 = 0; i < 3; i++) {
        unpack(og.part_buf1, u16(i + 8), og.pic_buf1, u16(mul16(i, 0x2A)));
    }
    gfx_text_panel_step(0, 0, 0, 0, 0, 0, FIRST_DITHER);
    if (!go_on()) {
        return;
    }
    dissolve(og.pic_buf0, { x: 0x13, y: 0x40, w: 0x0C, h: 0x78 });
    panel_and_blinks({ x: 0x24, y: 0x40, w: 0x28, h: 0xA8 }, PORTRAIT_FRAMES, hero_eyes({ x: 0x17, y: 0x68, w: 7, h: 0x18 }, mem_get_seg(s16(og.pic_buf1))));
}

/** What differs between the scenes of Ernst, Pietro and Ali, which are the same otherwise: each hero's emblem spins in the dark first. */
interface EmblemScene {
    /** Of OPGRAPH.LZW: in g_part_buf1 or else g_part_buf0. */
    readonly part: u16;
    readonly in_buf1: boolean;
    /** The hero's text panel: a picture of part 15. */
    readonly text: u16;
    /** The size of the emblem's three pictures (in colour, then two with a silhouette in each plane), and where it comes to rest. */
    readonly emblem: Place;
    readonly portrait_h: u16;
    /** The hero turned to the front. */
    readonly front: Place;
    readonly panel: Place;
    readonly eyes: Place;
}

/** Draws a frame of the emblem's silhouette into plane 3 alone, from `at` in g_pic_buf1, after clearing the last one. */
type Spin = (x: u16, y: u16, at: u16) => void;

/** Where frame `frame` of a silhouette is in g_pic_buf1: 0..3 plane n of the emblem's picture 1, 4..7 plane n - 4 of picture 2. */
const silhouette = (frame: s16, emblem: Place): u16 => u16(mul16(frame < 4 ? 1 : 2, picture_bytes(emblem)) + irem16(frame, 4));

/** The hero before stays so long (9 s) with his text panel while the next part is unpacked. */
const HOLD = 0x21C;

/**
 * The emblem's white silhouette moves in the dark as `move` draws it (false: a key skipped the rest), then shows its colours; the hero's portrait
 * appears, he turns to the front, his text panel appears, and he blinks.
 */
function emblem_scene(scene: EmblemScene, move: (spin: Spin) => boolean): void {
    const part_buf = scene.in_buf1 ? og.part_buf1 : og.part_buf0;
    timer_add(HOLD);
    load_part(part_buf, scene.part);
    for (let i: u16 = 0; i < 3; i++) {
        unpack(part_buf, i, og.pic_buf1, u16(mul16(i, picture_paras(scene.emblem))));
    }
    if (!go_on()) {
        return;
    }
    op_fade_out_clear();
    timer_add(60);
    fade_to(OG.pal_silhouette);
    if (og.skip !== 0) {
        return;
    }
    unpack(og.part_buf2, scene.text, og.pic_buf2);
    unpack(part_buf, 3, og.pic_buf0);
    if (!go_on()) {
        return;
    }
    const { w, h } = scene.emblem;
    const last: Last = { x: 0, y: 0 };
    const spin: Spin = (x, y, at) => {
        gfx_clear_plane3(last.x, last.y, w, h);
        gfx_put_plane(x, y, w, h, at, mem_get_seg(s16(og.pic_buf1)), PLANE3);
        last.x = x;
        last.y = y;
    };
    if (!move(spin)) {
        return;
    }
    timer_add(4);
    gfx_clear_plane3(last.x, last.y, w, h);
    put(og.pic_buf1, scene.emblem);
    fade_to(OG.pal_main);
    if (og.skip !== 0 || !go_on()) {
        return;
    }
    dissolve(og.pic_buf0, { ...PORTRAIT, h: scene.portrait_h });
    timer_add(0x78);
    unpack(part_buf, 4, og.pic_buf0);
    for (let i: u16 = 0; i < 3; i++) {
        unpack(part_buf, u16(i + 5), og.pic_buf1, u16(mul16(i, picture_paras(scene.eyes))));
    }
    gfx_text_panel_step(0, 0, 0, 0, 0, 0, FIRST_DITHER);
    if (!go_on()) {
        return;
    }
    dissolve(og.pic_buf0, scene.front);
    panel_and_blinks(scene.panel, PORTRAIT_FRAMES, hero_eyes(scene.eyes, mem_get_seg(s16(og.pic_buf1))));
}

const ERNST: EmblemScene = {
    part: 7, in_buf1: true, text: 3, emblem: { x: 7, y: 0xE8, w: 0x0C, h: 0x60 }, portrait_h: 0x118, front: { x: 0x17, y: 0x40, w: 0x0F, h: 0x78 },
    panel: { x: 0x2A, y: 0x50, w: 0x22, h: 0xC0 }, eyes: { x: 0x1A, y: 0x70, w: 6, h: 0x10 },
};
const ERNST_FRAMES = 0x1A;

/**
 * Scene 6: a quill's white silhouette spins along a curve in the dark (part 7, drawn into plane 3 alone) and shows its colours; Ernst's portrait
 * appears, he turns to the front, his text panel (15:3) appears on the right, and he blinks.
 * @addr OPEN:0000:66B3
 */
export function open_scene_ernst(): void {
    emblem_scene(ERNST, (spin) => {
        for (let i: u16 = 0; i < ERNST_FRAMES; i++) {
            timer_add(4);
            spin(og.ernst_quill_x(i), og.ernst_quill_y(i), silhouette(og.ernst_quill_frames(i), ERNST.emblem));
            if (!go_on()) {
                return false;
            }
        }
        return true;
    });
}

const PIETRO: EmblemScene = {
    part: 8, in_buf1: false, text: 4, emblem: { x: 0x3A, y: 0xB0, w: 7, h: 0x40 }, portrait_h: 0x118, front: { x: 0x2D, y: 0x50, w: 0x0C, h: 0x78 },
    panel: { x: 6, y: 0x40, w: 0x28, h: 0xA8 }, eyes: { x: 0x2F, y: 0x80, w: 6, h: 0x10 },
};
const PIETRO_BOUNCES = 0x13, PIETRO_SPINS_OUT = 0x19;

/**
 * Scene 7: a coin's white silhouette flips and bounces in the dark (part 8), spins at its place, slower and slower, and lies with its face up in
 * colour; Pietro's portrait appears, he turns to the front, his text panel (15:4) appears on the left, and he blinks.
 * @addr OPEN:0000:6A90
 */
export function open_scene_pietro(): void {
    emblem_scene(PIETRO, (spin) => {
        for (let i: u16 = 0; i < PIETRO_BOUNCES; i++) {
            timer_add(3);
            spin(og.pietro_coin_x(i), og.pietro_coin_y(i), silhouette(og.pietro_coin_frames(i), PIETRO.emblem));
            if (!go_on()) {
                return false;
            }
        }
        for (let i: u16 = 0; i < PIETRO_SPINS_OUT; i++) {
            timer_add(u16(shl16(int_abs(s16(shr16(i, 2) - 1)), 1) + 1)); // 3, 1, 3, 5, ... 11 ticks, each for 4 frames
            spin(PIETRO.emblem.x, PIETRO.emblem.y, silhouette(s16(i & 3), PIETRO.emblem));
            if (!go_on()) {
                return false;
            }
        }
        return true;
    });
}

const ALI: EmblemScene = {
    part: 9, in_buf1: true, text: 5, emblem: { x: 0x12, y: 0xE8, w: 0x11, h: 0x88 }, portrait_h: 0x128, front: { x: 0x14, y: 0x30, w: 0x0D, h: 0x80 },
    panel: { x: 0x2E, y: 0x40, w: 0x21, h: 0xC0 }, eyes: { x: 0x19, y: 0x58, w: 6, h: 0x10 },
};
/** Where Ali's dagger spins first, and for how many frames; then it flies by the tables. */
const ALI_SPINS: Place = { ...ALI.emblem, x: 0x30, y: 0x10 }, ALI_SPINNING = 0x19, ALI_FLIES = 0x1F;

/**
 * Scene 8: a dagger's white silhouette spins at the top right (part 9), flies down to the left in a curve and comes to rest, then shows its colours;
 * Ali's portrait appears, he turns to the front, his text panel (15:5) appears on the right, and he blinks.
 * @addr OPEN:0000:6EF8
 */
export function open_scene_ali(): void {
    emblem_scene(ALI, (spin) => {
        for (let i: u16 = 0; i < ALI_SPINNING; i++) {
            timer_add(2);
            spin(ALI_SPINS.x, ALI_SPINS.y, silhouette(s16(i & 7), ALI.emblem));
            if (!go_on()) {
                return false;
            }
        }
        for (let i: u16 = 0; i < ALI_FLIES; i++) {
            timer_add(2);
            spin(og.ali_dagger_x(i), og.ali_dagger_y(i), silhouette(og.ali_dagger_frames(i), ALI.emblem));
            if (!go_on()) {
                return false;
            }
        }
        return true;
    });
}

/** A twinkling star of scene 9: from frame `from` to frame `to` it is drawn, before and after cleared. */
interface Twinkle {
    readonly x: u16;
    readonly y: u16;
    readonly from: u16;
    readonly to: u16;
}

/** The three stars, pictures 0 to 4 of part 10 by women_star_frames, one after the other; each picture of 8 x 64. */
const STARS: readonly Twinkle[] = [{ x: 0x2A, y: 0x60, from: 0, to: 0x18 }, { x: 0x2D, y: 0xB0, from: 8, to: 0x20 }, { x: 0x35, y: 0x58, from: 0x10, to: 0x28 }];
const WOMEN_STAR = { w: 8, h: 0x40 } as const, WOMEN_STAR_PARAS = 0x80, WOMEN_STAR_FRAMES = 0x2A;

/** A woman's eyes: pictures `record` to `record` + 2 of part 10, unpacked over the portrait in g_pic_buf0, `paras` into it, after those before. */
interface WomansEyes {
    readonly at: Place;
    readonly record: u16;
    readonly paras: u16;
    readonly phase: u16;
    readonly period: u16;
}

const WOMEN_EYES: readonly WomansEyes[] = [
    { at: { x: 0x2B, y: 0x78, w: 6, h: 0x10 }, record: 6, paras: 0, phase: 0, period: 50 },
    { at: { x: 0x2E, y: 0xC0, w: 6, h: 0x18 }, record: 9, paras: 0x48, phase: 40, period: 60 },
    { at: { x: 0x37, y: 0x70, w: 6, h: 0x10 }, record: 12, paras: 0xB4, phase: 52, period: 55 },
];
const WOMEN_PANEL: Place = { x: 10, y: 0xB0, w: 0x14, h: 0x28 }, WOMEN_FRAMES = 0x41;

/**
 * Scene 9: three stars twinkle in the dark one after the other (part 10); the three women's portrait appears, a line of text (15:6) below them, and each
 * blinks when it is her turn. g_flip changes each frame, which nothing notices. The text panel isn't set up, so it begins with the dither that the last
 * one left: after Ali's eight steps all of it at once.
 * @addr OPEN:0000:7367
 */
export function open_scene_three_women(): void {
    timer_add(HOLD);
    load_part(og.part_buf0, 10);
    unpack(og.part_buf0, 5, og.pic_buf0);
    for (let i: u16 = 0; i < 5; i++) {
        unpack(og.part_buf0, i, og.pic_buf1, u16(mul16(i, WOMEN_STAR_PARAS)));
    }
    if (!go_on()) {
        return;
    }
    op_fade_out_clear();
    timer_add(60);
    fade_to(OG.pal_main);
    if (og.skip !== 0) {
        return;
    }
    unpack(og.part_buf2, 6, og.pic_buf2);
    if (!go_on()) {
        return;
    }
    for (let frame: u16 = 0; frame < WOMEN_STAR_FRAMES; frame++) {
        timer_add(2);
        og.flip = u8(og.flip ^ 1);
        for (const star of STARS) {
            if (frame >= star.from && frame <= star.to) {
                const at = shl16(og.women_star_frames(frame & 7), 11);
                gfx_put_planar_far_open(star.x, star.y, WOMEN_STAR.w, WOMEN_STAR.h, 0, at, mem_get_seg(s16(og.pic_buf1)));
            } else {
                gfx_clear_3planes(star.x, star.y, WOMEN_STAR.w, WOMEN_STAR.h);
            }
        }
        if (!go_on()) {
            return;
        }
    }
    dissolve(og.pic_buf0, PORTRAIT);
    timer_add(0x50);
    for (let i: u16 = 0; i < 3; i++) {
        for (const eyes of WOMEN_EYES) {
            unpack(og.part_buf0, u16(eyes.record + i), og.pic_buf0, u16(eyes.paras + mul16(i, picture_paras(eyes.at))));
        }
    }
    const seg = mem_get_seg(s16(og.pic_buf0));
    if (!go_on()) {
        return;
    }
    panel_and_blinks(WOMEN_PANEL, WOMEN_FRAMES, ...WOMEN_EYES.map((eyes): Eyes => ({ ...eyes, seg: u16(seg + eyes.paras) })));
}

/** The two men's glowing eyes: pictures 0 to 4 of part 11 for the first, 5 to 9 for the second, by two_men_glow. */
const FIRST_GLOW: Place = { x: 0x1B, y: 0x48, w: 9, h: 0x28 }, SECOND_GLOW: Place = { x: 0x11, y: 0xC8, w: 0x0A, h: 0x30 };
const SECOND_GLOW_PARAS = 0x1C2, GLOW_FRAMES = 0x10, NO_GLOW = 0xF;
const TWO_MEN_PANEL: Place = { x: 0x2C, y: 0x90, w: 0x17, h: 0x40 }, TWO_MEN_FRAMES = 0x28;

/**
 * Scene 10: the two men's eyes glow in the dark (part 11), from a slit to a burst of light and back; their portrait appears, and their text panel (15:7)
 * on the right; they don't blink. Its hold is only 8 ticks; the text panel isn't set up, as in scene 9.
 * @addr OPEN:0000:7780
 */
export function open_scene_two_men(): void {
    timer_add(8);
    load_part(og.part_buf1, 11);
    unpack(og.part_buf1, 10, og.pic_buf0);
    for (let i: u16 = 0; i < 5; i++) {
        unpack(og.part_buf1, i, og.pic_buf1, u16(mul16(i, picture_paras(FIRST_GLOW))));
        unpack(og.part_buf1, u16(i + 5), og.pic_buf1, u16(SECOND_GLOW_PARAS + mul16(i, picture_paras(SECOND_GLOW))));
    }
    if (!go_on()) {
        return;
    }
    op_fade_out_clear();
    timer_add(60);
    fade_to(OG.pal_two_men);
    if (og.skip !== 0) {
        return;
    }
    unpack(og.part_buf2, 7, og.pic_buf2);
    if (!go_on()) {
        return;
    }
    const glows = mem_get_seg(s16(og.pic_buf1));
    for (let frame: u16 = 0; frame < GLOW_FRAMES; frame++) {
        timer_add(4);
        const glow = og.two_men_glow(frame);
        const first = glow & 0xF, second = shr16(glow & 0xF0, 4);
        if (first !== NO_GLOW) {
            const { x, y, w, h } = FIRST_GLOW;
            gfx_put_planar_far_open(x, y, w, h, 0, u16(mul16(first, picture_bytes(FIRST_GLOW))), glows);
        }
        if (second !== NO_GLOW) {
            const { x, y, w, h } = SECOND_GLOW;
            gfx_put_planar_far_open(x, y, w, h, 0, u16(mul16(second, picture_bytes(SECOND_GLOW))), u16(glows + SECOND_GLOW_PARAS));
        }
        if (!go_on()) {
            return;
        }
    }
    dissolve(og.pic_buf0, PORTRAIT);
    for (let frame: u16 = 0; frame < TWO_MEN_FRAMES; frame++) {
        timer_add(3);
        if (frame < PANEL_STEPS) {
            const { x, y, w, h } = TWO_MEN_PANEL;
            gfx_text_panel_step(x, y, w, h, 0, mem_get_seg(s16(og.pic_buf2)), 0);
        }
        if (!go_on()) {
            return;
        }
    }
}
