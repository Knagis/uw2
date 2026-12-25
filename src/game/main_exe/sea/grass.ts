// What grassland looks like, for the option `detailed_land` (decomp repo, docs/port/grass.md): the game has no such tiles. Only colours of its other land are used, for the view at sea and for the maps on paper.
import type { u8 } from "../../x86/int.ts";
import { Land, Side } from "./land_kinds.ts";
import { GrassSnow } from "./snow.ts";

/** Black, dark green, green, gold and white, as numbers of colours. On paper the same numbers are other colours: from g and k, which are nearly black, over s, d and o to c, the lightest. */
const COLOURS: Readonly<Record<string, u8>> = { k: 10, s: 8, o: 11, d: 13, g: 14, c: 15 };
const picture = (text: string): readonly u8[] => Array.from(text.replaceAll(/\s/g, ""), (letter) => COLOURS[letter]!);
export type Grass = typeof Land.steppe | typeof Land.dry | typeof Land.meadow;
export const is_grass = (kind: Land): kind is Grass => kind >= Land.steppe;

/** 16 x 16 pixels. */
const AT_SEA: Readonly<Record<Grass, readonly u8[]>> = {
    [Land.steppe]: picture(`
        cococogococococo ogogoooooooooooo cogococococococo oooooooooddgogoo
        cococococogogoco ooooooooooooooog cocogdgococococo ooooogoooooooooo
        cocococococogogo ooooooogooooogoo cgcdcgcococococo oogogoooogoooooo
        cocococococococo oooooooogogooooo gococococgcocogo ooogooooooooooog`),
    [Land.dry]: picture(`
        ogogogogogogogog gogogogogdgdgooo ogooooogogdgogog goooooogogogogog
        dgooogogogogogdg goggogooogogogod ogogogogogooooog gododogogooooogo
        oooodogogddogoog oogogogogogogogo ogogooooogogogog gogooooogododogo
        ogogogogogodogog ooogogogogogoooo ogododogooogogog oogodogooogogoog`),
    [Land.meadow]: picture(`
        dgdgdgdgdgdgdgdg gdggddgdgdgdgdgd dgdgdgdgdgdggdgg gdgdgdgdgdgdgggd
        dgdgdgggdgdgdgdg gdgdggggddgddgdg dgdgdggddgdgdgdg gdgdgdgdgdgdgdgd
        dgdddgdgdgdgdgdg gdgdgdgdgdgdgdgd dgdgdgdgdgggdgdg gdgdgdgdggggggdg
        dgdgdgdgdggddgdg gddgddgdgdgdgdgd dgdgdgdgdgdgdgdg gdgdgdgdgdgdgddd`),
};
/** 8 x 8 pixels: small signs for grass on light paper. */
const ON_PAPER: Readonly<Record<Grass, readonly u8[]>> = {
    [Land.steppe]: picture("cccccccc cscccccc cccccccc cccccccc cccccscc cccccccc cccccccc cccccccc"),
    [Land.dry]: picture("cccccccc cscscccc ccsccccc cccccccc cccccscs ccccccsc cccccccc cccccccc"),
    [Land.meadow]: picture("dcdcdcdc cgcgcdcd dcgcdcdc cdcdcdcd dcdcdgdg cdcdcdgd dcdcdcdc cdcdcdcd"),
};

export const grass_colour = (kind: Grass, x: number, y: number, is_paper: boolean): u8 => (is_paper ? ON_PAPER[kind][(y >> 1) * 8 + (x >> 1)]! : AT_SEA[kind][y * 16 + x]!);

/** Of sixteen pixels these change first: an even sprinkle. */
const ORDER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const order_of = (x: number, y: number): number => ORDER[(y & 3) * 4 + (x & 3)]!;

/** Has the greener land on these sides of a tile come as far as this pixel? With two sides that meet the edge goes from corner to corner, like that of the forest. It becomes thinner over some pixels. */
export function reaches(sides: number, x: number, y: number): boolean {
    const across = (sides & Side.left) !== 0 ? x : (sides & Side.right) !== 0 ? 15 - x : undefined, down = (sides & Side.up) !== 0 ? y : (sides & Side.down) !== 0 ? 15 - y : undefined;
    const distance = across === undefined ? down! : down === undefined ? across : across + down - 13;
    return order_of(x, y) < 16 - 2 * distance;
}

/** How snow covers 16 x 16 pixels of grass: from which `GrassSnow` on a place is white; in deep snow a few blades (g, d) and drifts (s) are to be seen. */
const SNOW = `
    1222321111121111 2333333211222221 23g3g22112333321 233d322133333321
    1223122123333221 2111222232332s21 1111233333ss2223 3321233332123233
    g3222333322123g3 3321113s2112132d 322332211s221213 2233331322232212
    3233332133333312 1333322123333321 1223221122333321 1sss211112222221`.replaceAll(/\s/g, "");
/** Snow on grass comes in patches that grow until they meet, so that nobody sees where one tile ends and the next begins. */
export function snow_on_grass(colour: u8, x: number, y: number, snow: GrassSnow): u8 {
    const sign = SNOW[y * 16 + x]!, blade = COLOURS[sign];
    if (snow === GrassSnow.deep) {
        return blade ?? COLOURS["c"]!;
    }
    return snow >= (blade === undefined ? Number(sign) : sign === "s" ? GrassSnow.half : GrassSnow.deep) ? COLOURS["c"]! : colour;
}
