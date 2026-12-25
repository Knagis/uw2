// Other pictures of the land, for the option `detailed_land`: sand in the deserts (decomp repo, docs/port/deserts.md), grassland (docs/port/grass.md) and snow in winter (docs/port/snow.md). They are made from
// the game's own tiles by rules for their colours, and have only colours that those tiles have, too, so that they become dark at night like everything around them.
import { g } from "../../gen/globals.ts";
import type { CellPicture } from "../../kl/gfx/tile.ts";
import { ram } from "../../machine/mem.ts";
import { u16, u32, u8 } from "../../x86/int.ts";
import { grass_colour, is_grass, reaches, snow_on_grass } from "./grass.ts";
import { type Ground, IN_FOREST, Land, Side } from "./land_kinds.ts";
import { GrassSnow, Snow } from "./snow.ts";

const SIDE = 16, HALF = 8, TILE_BYTES = 0x80, PLANE_BYTES = 0x20;

/** Colours of the tiles. */
const BLACK = 0, GRAY = 8, BLUE = 9, BROWN = 10, GOLD = 11, LIGHT_BLUE = 12, DARK_GREEN = 13, GREEN = 14, WHITE = 15;

type Kind = "coast" | "mountain" | "land" | "river" | "port" | "village";
/** The tiles that can look different; not ice, and the two sights that the game has in the desert. From, to (see sea.md section 9). */
const KINDS: readonly (readonly [first: u8, last: u8, kind: Kind])[] = [
    [0x01, 0x10, "coast"], [0x19, 0x20, "coast"], [0x34, 0x3F, "mountain"], [0x41, 0x41, "land"], [0x42, 0x47, "river"], [0x49, 0x49, "land"], [0x4A, 0x4F, "river"], [0x59, 0x59, "land"],
    [0x69, 0x70, "land"], [0x74, 0x7B, "port"], [0x7C, 0x7F, "village"],
];
/** A sign isn't land itself: it stands on some (`sign_on`). */
type LandKind = Exclude<Kind, "port">;
export const kind_of = (tile: u8): Kind | undefined => KINDS.find(([first, last]) => first <= tile && tile <= last)?.[2];

/** The game's forest, and its coasts; both also for the warm belt. */
const FOREST = 0x49, FOREST_COASTS = 0x09, WARM_FOREST = 0x41, WARM_COASTS = 0x01;
/** The tile of the forest in place of one with the game's sand, or that tile itself. Such are on the banks of the Nile, and where an unknown village has sand on its left. */
function in_forest(tile: u8, kind: Kind, { is_warm = false }: Ground): u8 {
    if (kind === "coast" && tile >= SAND_COASTS) {
        return u8(tile - SAND_COASTS + (is_warm ? WARM_COASTS : FOREST_COASTS));
    }
    return kind === "land" && tile >= SAND ? is_warm ? WARM_FOREST : FOREST : tile;
}
/** The game's ice: land, its coasts, in the order of those of the forest, and two rivers. */
const ICE = 0x51, ICE_COASTS = 0x11, COASTS = 8;
const ICE_RIVERS: ReadonlyMap<u8, u8> = new Map([[0x42, 0x52], [0x43, 0x53], [0x4A, 0x52], [0x4B, 0x53]]);

/** The game's sand: land, its coasts, and the first tile of its edges, with trees. */
const SAND = 0x59, SAND_COASTS = 0x19, SAND_EDGES = 0x69;
/** The game's coasts, and its edges of the sand: on which sides of the tile the land or the forest is. */
const SHAPES: readonly number[] = [Side.left + Side.up, Side.up, Side.up + Side.right, Side.left, Side.right, Side.left + Side.down, Side.down, Side.right + Side.down];
/** Its rivers: two of these shapes together, one above the other or side by side. It has none with banks of sand. */
const RIVER_SHAPES: readonly (readonly [first: number, second: number, beside: boolean])[] = [
    [1, 6, false], [3, 4, true], [0, 5, false], [2, 7, false], [0, 2, true], [5, 7, true],
];
const river_shapes = (tile: u8): (typeof RIVER_SHAPES)[number] => RIVER_SHAPES[(tile - 0x42) & 7]!;

/** The tile of ice for this place, if there is one. */
function ice_tile(tile: u8, kind: Kind): u8 | undefined {
    switch (kind) {
        case "coast":
            return u8(ICE_COASTS + ((tile - 1) & (COASTS - 1)));
        case "land":
            return ICE;
        case "river":
            return ICE_RIVERS.get(tile);
        default:
            return undefined;
    }
}

/** The 16 x 16 colours of a tile in memory, row by row. */
function colours_of(tile: u8): u8[] {
    const seg = u16(g.map_tiles >>> 16), start = u16(tile * TILE_BYTES);
    return Array.from({ length: SIDE * SIDE }, (_, i) => {
        const at = u16(start + (i >> 3)), bit = 7 - (i & 7);
        return u8([0, 1, 2, 3].reduce((colour, plane) => colour | (((ram.rd8(seg, at + plane * PLANE_BYTES) >> bit) & 1) << plane), 0));
    });
}

/** The snow on a tile, and the ice. */
export interface Winter {
    /** On the land. */
    readonly snow: Snow;
    /** On grass. */
    readonly grass?: GrassSnow;
    /** On the mountain that stands there. */
    readonly peak?: Snow;
    /** Its water is too narrow for a ship, and freezes. */
    readonly narrow?: boolean;
    /** The sides on which water follows that doesn't freeze, added to each other: `Side`. */
    readonly open?: number;
}

/** The pixels of a tile, for the rules. */
class Picture {
    readonly #pixels: ArrayLike<u8>;

    public constructor(pixels: ArrayLike<u8>) {
        this.#pixels = pixels;
    }
    public static of(tile: number): Picture {
        return new Picture(colours_of(u8(tile)));
    }

    /** Beyond an edge the tile begins again: beside a forest there is mostly more of it. */
    public at(x: number, y: number): u8 {
        return this.#pixels[(y & (SIDE - 1)) * SIDE + (x & (SIDE - 1))]!;
    }

    /** Is this water? Black belongs to what is around it. */
    public is_water(x: number, y: number): boolean {
        if (this.at(x, y) !== BLACK) {
            return is_blue(this.at(x, y));
        }
        let water = 0;
        for (let row = Math.max(y - 1, 0); row <= Math.min(y + 1, SIDE - 1); row++) {
            for (let column = Math.max(x - 1, 0); column <= Math.min(x + 1, SIDE - 1); column++) {
                const beside = this.at(column, row);
                water += beside === BLACK ? 0 : is_blue(beside) ? 1 : -1;
            }
        }
        return water > 0;
    }

    /** Are the pixels around this one, or most of them, the same as in the other picture? */
    public is_like(other: Picture, x: number, y: number): boolean {
        let same = 0;
        for (let row = y - 1; row <= y + 1; row++) {
            for (let column = x - 1; column <= x + 1; column++) {
                same += this.at(column, row) === other.at(column, row) ? 1 : 0;
            }
        }
        return same > 5;
    }

    /** A picture of the same size. */
    public changed(rule: (colour: u8, x: number, y: number) => u8): Uint8Array {
        return Uint8Array.from(this.#pixels, (colour, i) => rule(colour, i & (SIDE - 1), i >> 4));
    }
}
const is_blue = (colour: u8): boolean => colour === BLUE || colour === LIGHT_BLUE;

/** Towards open water the ice ends in points, at most so many pixels before the edge. */
const POINTS = [3, 1, 2, 4, 2, 0, 3, 5, 3, 1, 4, 2, 1, 3, 5, 2];
const is_frozen = (x: number, y: number, open: number): boolean =>
    !((open & Side.left) !== 0 && x < POINTS[y]!) && !((open & Side.right) !== 0 && SIDE - 1 - x < POINTS[y]!) &&
    !((open & Side.up) !== 0 && y < POINTS[x]!) && !((open & Side.down) !== 0 && SIDE - 1 - y < POINTS[x]!);

/** Snow in a village: on the meadow around the houses, and on their roofs, which have two colours by turns. Walls, windows and shadows stay. `above`: the colour two pixels above. */
function on_village(colour: u8, above: u8, snow: Snow): u8 {
    const full = snow > Snow.light;
    switch (colour) {
        case BROWN: // the edge of a roof without a black line
            return above === DARK_GREEN ? WHITE : BROWN;
        case GREEN:
            return full ? GRAY : WHITE;
        case DARK_GREEN:
            return full ? WHITE : DARK_GREEN;
        case GOLD:
            return WHITE;
        default:
            return colour;
    }
}

/** Snow on trees and beaches. */
function on_forest(picture: Picture, colour: u8, x: number, y: number, snow: Snow): u8 {
    const above = picture.at(x, y - 1), in_shadow = above === BLACK, is_even = ((x + y) & 1) === 0;
    if (snow === Snow.none) {
        return colour;
    }
    if (snow === Snow.ice) {
        return colour === BLACK && in_shadow && is_even ? LIGHT_BLUE : WHITE;
    }
    const full = snow === Snow.full;
    switch (colour) {
        case GREEN: // where the light falls on a tree
            return full || in_shadow || is_even ? WHITE : GREEN;
        case DARK_GREEN:
            return in_shadow || (full && (above === GREEN || picture.at(x - 1, y) === BLACK)) ? WHITE : full ? GRAY : DARK_GREEN;
        case BLACK:
            if (in_shadow) {
                return full && picture.at(x, y + 1) !== BLACK ? DARK_GREEN : full && is_even ? GRAY : BLACK;
            }
            return full || is_even ? DARK_GREEN : BLACK;
        case GOLD:
            return WHITE;
        case BROWN:
            return full ? GRAY : BROWN;
        default:
            return colour;
    }
}

/** Snow on rocks: those that lie in the sun are brown or white, those in the shade gray. */
function on_rock(picture: Picture, colour: u8, x: number, y: number, snow: Snow): u8 {
    switch (colour) {
        case GOLD:
            return WHITE;
        case BROWN:
            return snow === Snow.light ? BROWN : GRAY;
        case GRAY:
            return snow !== Snow.light && picture.at(x, y - 1) === WHITE ? WHITE : GRAY;
        default:
            return colour;
    }
}

const is_green = (colour: u8): boolean => colour === GREEN || colour === DARK_GREEN;

/** Does forest show at this place of a mountain or a coast? The game's mountains are drawn over its forest. */
const is_wooded = (mountain: Picture, forest: Picture, x: number, y: number): boolean => is_green(mountain.at(x, y)) || mountain.is_like(forest, x, y);

/** Black pixels between the trees around a mountain, which aren't shadows of the rocks: hardly any rock is beside them. */
function is_speck(mountain: Picture, forest: Picture, x: number, y: number): boolean {
    let rocks = 0;
    for (let row = Math.max(y - 1, 0); row <= Math.min(y + 1, SIDE - 1); row++) {
        for (let column = Math.max(x - 1, 0); column <= Math.min(x + 1, SIDE - 1); column++) {
            rocks += is_wooded(mountain, forest, column, row) ? 0 : 1;
        }
    }
    return mountain.at(x, y) === BLACK && rocks < 4;
}

/** The sign of a port is two tiles wide and high. Its pixels are counted row by row. */
const SIGN = 2 * SIDE, SHORTEST_LINE = 4;
const STEPS: readonly (readonly [right: number, down: number])[] = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]];
/** The pixels at the four sides of this one, or, with 8, also those at its corners. */
const beside = (at: number, count: 4 | 8): number[] => STEPS.slice(0, count).flatMap(([right, down]) => {
    const [x, y] = [(at & (SIGN - 1)) + right, (at >> 5) + down];
    return x >= 0 && y >= 0 && x < SIGN && y < SIGN ? [y * SIGN + x] : [];
});
/** All pixels of this kind that can be reached from these, from each to those around it. */
function reached(from: readonly number[], is_open: (at: number) => boolean): Set<number> {
    const found = new Set(from.filter(is_open));
    for (const at of found) { // it comes to those that are added meanwhile, too
        for (const next of beside(at, 8).filter(is_open)) {
            found.add(next);
        }
    }
    return found;
}

/**
 * Around the frame of a port's sign the game has black and the blue of the sea, up to the edge of the four tiles. In the dark forest nobody sees that, but on sand or snow one does. So the ground
 * belongs everywhere outside of the frame, but for the black line along it, without which it is hard to see on light ground. Where the game has only dots of that line, they aren't kept.
 */
function around_sign(tile: u8): (x: number, y: number) => boolean {
    const four = [0, 1, 2, 3].map((i) => Picture.of((tile & ~3) + i)), colour_at = (at: number): u8 => four[((at >> 4) & 1) + 2 * (at >> 9)]!.at(at, at >> 5);
    const edge = Array.from({ length: SIGN }, (_, i) => [i, (SIGN - 1) * SIGN + i, i * SIGN, i * SIGN + SIGN - 1]).flat();
    const outside = reached(edge, (at) => colour_at(at) === BLACK || is_blue(colour_at(at)));
    const dots = new Set([...outside].filter((at) => colour_at(at) === BLACK && beside(at, 4).some((next) => !outside.has(next))));
    const ground = new Set([...outside].filter((at) => !dots.has(at) || reached([at], (next) => dots.has(next)).size < SHORTEST_LINE));
    const first = ((tile & 1) + ((tile >> 1) & 1) * SIGN) * SIDE;
    return (x, y) => ground.has(first + y * SIGN + x);
}

/** A tile on its ground, without snow. */
interface OnGround {
    readonly picture: Picture;
    /** The open land at this place, without trees. Forest: everything else, also houses, rocks and beaches of the tile. */
    readonly land_at: (x: number, y: number) => Land;
}

/** Open land, with the trees at the edge of the forest on some of its sides. */
function open_land({ kind, trees, greener }: Ground, is_paper: boolean): OnGround {
    const sand = Picture.of(SAND), edge = trees === 0 ? sand : Picture.of(SAND_EDGES + SHAPES.indexOf(trees)), middle = (n: number): number => Math.min(Math.max(n, 1), SIDE - 2);
    const land_at = (x: number, y: number): Land => (!edge.is_like(sand, middle(x), middle(y)) ? Land.forest : greener && reaches(greener.sides, x, y) ? greener.kind : kind);
    return { picture: new Picture(edge.changed((colour, x, y) => {
        const land = land_at(x, y);
        return is_grass(land) ? grass_colour(land, x, y, is_paper) : colour;
    })), land_at };
}

/** A coast or a river with banks of sand. */
function sandy_water(tile: u8, kind: "coast" | "river"): Picture {
    if (kind === "coast") {
        return Picture.of(SAND_COASTS + ((tile - 1) & (COASTS - 1)));
    }
    const [first, second, are_beside] = river_shapes(tile);
    const [one, other] = [Picture.of(SAND_COASTS + first), Picture.of(SAND_COASTS + second)];
    return new Picture(one.changed((colour, x, y) => ((are_beside ? x : y) < HALF ? colour : other.at(x, y))));
}

/** Is this the beach before the grass? */
function is_beach(water: Picture, x: number, y: number): boolean {
    for (let row = Math.max(y - 1, 0); row <= Math.min(y + 1, SIDE - 1); row++) {
        for (let column = Math.max(x - 1, 0); column <= Math.min(x + 1, SIDE - 1); column++) {
            if (is_blue(water.at(column, row))) {
                return true;
            }
        }
    }
    return false;
}

function on_ground(tile: u8, kind: LandKind, on: Ground, is_paper: boolean): OnGround {
    const own = Picture.of(tile);
    if (on.kind === Land.forest) {
        return { picture: own, land_at: () => Land.forest };
    }
    const open = open_land(on, is_paper), { picture: ground, land_at } = open;
    /** What the tile has instead of its own forest or meadow is the ground. */
    const with_ground = (is_open: (x: number, y: number) => boolean): OnGround =>
        ({ picture: new Picture(own.changed((colour, x, y) => (is_open(x, y) ? ground.at(x, y) : colour))), land_at: (x, y) => (is_open(x, y) ? land_at(x, y) : Land.forest) });
    switch (kind) {
        case "land":
            return open;
        case "mountain": {
            const forest = Picture.of(FOREST);
            return with_ground((x, y) => is_wooded(own, forest, x, y) || is_speck(own, forest, x, y));
        }
        case "village":
            return with_ground((x, y) => is_green(own.at(x, y)));
        default: {
            const sandy = sandy_water(tile, kind), wooded = Picture.of(in_forest(tile, kind, on));
            const land_here = (x: number, y: number): Land => {
                const land = land_at(x, y);
                return land === Land.forest || sandy.is_water(x, y) || (is_grass(land) && is_beach(sandy, x, y)) ? Land.forest : land;
            };
            return { picture: new Picture(wooded.changed((colour, x, y) => (land_at(x, y) === Land.forest ? colour : is_grass(land_here(x, y)) ? ground.at(x, y) : sandy.at(x, y)))), land_at: land_here };
        }
    }
}

/** The picture of this tile on its ground, with snow, and ice on its water where it is narrow. */
function drawn(tile: u8, kind: LandKind, ground: Ground, { snow, grass, peak, narrow, open }: Required<Winter>, is_paper: boolean): Uint8Array {
    const { picture, land_at } = on_ground(tile, kind, ground, is_paper), own = Picture.of(tile), forest = Picture.of(FOREST), frozen = narrow && snow >= Snow.full;
    /** Beside the white slope of a mountain: white on white needs a line. */
    const is_below_slope = (x: number, y: number): boolean => kind === "mountain" && x > 0 && own.at(x - 1, y) === WHITE && !own.is_like(forest, x - 1, y);
    return picture.changed((colour, x, y) => {
        const land = land_at(x, y);
        if (is_grass(land)) {
            return grass === GrassSnow.deep && is_below_slope(x, y) ? GRAY : snow_on_grass(colour, x, y, grass);
        }
        if (land === Land.sand) {
            return colour;
        }
        switch (kind) {
            case "village":
                if (is_green(own.at(x, y)) && ground.kind !== Land.forest) {
                    return on_forest(picture, colour, x, y, snow);
                }
                return ground.kind === Land.sand || snow === Snow.none ? colour : on_village(colour, picture.at(x, y - 2), snow);
            case "mountain":
                if (is_wooded(own, forest, x, y)) {
                    return snow > Snow.light && is_below_slope(x, y) ? GRAY : on_forest(picture, colour, x, y, snow);
                }
                return peak === Snow.none ? colour : on_rock(own, colour, x, y, peak);
            default:
                if (picture.is_water(x, y)) {
                    return !frozen || !is_frozen(x, y, open) ? colour : colour === LIGHT_BLUE ? WHITE : LIGHT_BLUE;
                }
                return on_forest(picture, colour, x, y, snow);
        }
    });
}

/** The game's own tile for this land on this ground, without snow, if it has one. */
function game_tile(tile: u8, kind: Kind, { kind: land, trees, greener }: Ground): u8 | undefined {
    if (land === Land.forest) {
        return tile;
    }
    if (is_grass(land) || greener) {
        return undefined;
    }
    switch (kind) {
        case "coast":
            return trees === 0 ? u8(SAND_COASTS + ((tile - 1) & (COASTS - 1))) : undefined;
        case "land":
            return trees === 0 ? SAND : u8(SAND_EDGES + SHAPES.indexOf(trees));
        default:
            return undefined;
    }
}

/** The sign of a port on this land: around its frame lies what the land beside it shows, with its snow. */
function sign_on(land: CellPicture | undefined, tile: u8): Uint8Array {
    const colours = land && "pixels" in land ? land.pixels : colours_of(land?.tile ?? SAND), is_ground = around_sign(tile);
    return Picture.of(tile).changed((colour, x, y) => (is_ground(x, y) ? u8(colours[y * SIDE + x]!) : colour));
}

/** Made when they are needed for the first time. @unsaved they follow from the game's tiles, which are the same in every game */
const pictures = new Map<number, CellPicture>(), paper_pictures = new Map<number, CellPicture>();

/**
 * The picture of this tile of the world on this ground and with this snow; undefined: the game's own. `is_paper`: for the maps, whose colours are others; there the grass has signs of its own. Their keys
 * are the same.
 */
export function land_picture(tile: u8, ground: Ground, winter: Winter = { snow: Snow.none }, is_paper = false): CellPicture | undefined {
    const { narrow = false, open = 0 } = winter, kind = kind_of(tile), is_sand = ground.kind === Land.sand;
    if (kind === undefined) {
        return undefined;
    }
    const peak = kind === "mountain" ? winter.peak ?? Snow.none : Snow.none, own = ground.kind === Land.forest ? in_forest(tile, kind, ground) : tile;
    const snow = !is_sand || ground.trees !== 0 || narrow ? winter.snow : Snow.none; // none on sand alone
    const grass = is_grass(ground.kind) || ground.greener ? winter.grass ?? GrassSnow.none : GrassSnow.none;
    const same = Math.max(snow, grass, peak) === Snow.none ? game_tile(own, kind, ground) : undefined;
    if (same === tile) {
        return undefined;
    }
    const land = ground.kind + 8 * (ground.greener?.kind ?? 0) + 0x40 * ground.trees + 0x400 * (ground.greener?.sides ?? 0) + 0x4000 * grass;
    const key = u32(tile + 0x100 * snow + 0x400 * (kind === "mountain" ? peak : narrow ? 1 + 2 * open : 0) + (ground.is_warm === true ? 0x8000 : 0) + 0x10000 * land);
    const known = is_paper ? paper_pictures : pictures;
    let picture = known.get(key);
    if (!picture) {
        if (kind === "port") {
            picture = { key, pixels: sign_on(land_picture(SAND, ground, { snow, grass }), tile) };
        } else {
            const ice = snow === Snow.ice && !is_sand ? ice_tile(own, kind) : undefined, shown = same ?? (narrow ? undefined : ice);
            const on = ice === undefined ? ground : IN_FOREST;
            picture = shown === undefined ? { key, pixels: drawn(ice ?? own, ice === undefined ? kind : "river", on, { snow, grass, peak, narrow, open }, is_paper) } : { key, tile: shown };
        }
        known.set(key, picture);
    }
    return picture;
}
