// Option `compass_reach`: the compass of the streets and the wheel at sea, which lead the hero with a click, reach farther. In the original each direction is a small rectangle on its arrow or
// spoke, with gaps between them (g.town_click_areas, g.sea_buttons); so a finger that misses one by a few pixels does nothing, or something else.
import { g } from "../../gen/globals.ts";
import { int_abs } from "../../kl/math.ts";
import { s16, u8 } from "../../x86/int.ts";
import { opt } from "../options.ts";

/** The field of both at the right of the screen: between the map and the command buttons. */
const LEFT = 480, RIGHT = 617;
/** Half the width of the compass's middle, which means no direction. */
const MIDDLE = 8;

/** Middle and reach in pixels: one and a half times as far as the rectangles go to the side. The middle is that of the picture; the rectangles of the compass lie 4 pixels further right and 8 further down. */
const COMPASS = { x: 548, y: 348, reach: 72 } as const;
const WHEEL = { x: 552, y: 328, reach: 96 } as const;

/** From the middle of the compass or the wheel to this point, if that is in reach. */
function from_middle({ x, y, reach }: { readonly x: number; readonly y: number; readonly reach: number }, at_x: s16, at_y: s16): readonly [right: s16, down: s16] | undefined {
    const [right, down] = [s16(at_x - x), s16(at_y - y)], [across, along] = [int_abs(right), int_abs(down)];
    const is_near = across <= reach && along <= reach && u8(across) * u8(across) + u8(along) * u8(along) <= reach * reach;
    return is_near && at_x >= LEFT && at_x <= RIGHT ? [right, down] : undefined;
}

/** Option `compass_reach`: the direction of the compass at this point: 0 up, 1 right, 2 down, 3 left. undefined: none. */
export function compass_at(x: s16, y: s16): u8 | undefined {
    if (!opt.compass_reach) {
        return undefined;
    }
    const [right, down] = from_middle(COMPASS, x, y) ?? [s16(0), s16(0)];
    if (int_abs(right) < MIDDLE && int_abs(down) < MIDDLE) {
        return undefined;
    }
    return int_abs(down) < int_abs(right) ? (right < 0 ? 3 : 1) : down < 0 ? 0 : 2;
}

/** The wheel's hub in g.sea_buttons, behind the 8 headings: there one chooses a destination. */
export const HUB = 8;

/** Option `compass_reach`: the heading of the wheel at this point: 0 north, then clockwise up to 7, each an eighth of the circle. undefined: none, also on the hub. */
export function heading_at(x: s16, y: s16): u8 | undefined {
    const hub = g.sea_buttons(HUB);
    if (!opt.compass_reach || (hub.x <= x && x <= s16(hub.x + hub.w) && hub.y <= y && y <= s16(hub.y + hub.h))) {
        return undefined;
    }
    const way = from_middle(WHEEL, x, y);
    if (!way) {
        return undefined;
    }
    const [right, down] = way;
    const [across, along] = [u8(int_abs(right)), u8(int_abs(down))]; // at most 96
    const is_steep = across * 12 <= along * 5, is_flat = along * 12 <= across * 5; // 5 / 12: the tangent of half an eighth
    if (is_steep) {
        return down < 0 ? 0 : 4;
    }
    if (is_flat) {
        return right < 0 ? 6 : 2;
    }
    return right < 0 ? (down < 0 ? 7 : 5) : down < 0 ? 1 : 3;
}
