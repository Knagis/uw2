// What kind of land there is on each tile of the world, for the option `detailed_land` (decomp repo, docs/port/deserts.md, grass.md). It is always the same: scripts/gen-land.ts has worked it out from areas and
// the game's map. The game knows nothing of it: its own map has forest nearly everywhere.
import { LAND, LAND_HEIGHT, LAND_KINDS, LAND_WIDTH } from "../../gen/land.ts";
import { irem16, mul16, s16, u8 } from "../../x86/int.ts";
import { read_tiles } from "./land_code.ts";

/** Forest is the land that has no other kind; of the open land each kind is greener than the one before it. Dry grass is savanna. */
export const Land = { forest: 0, sand: 1, steppe: 2, dry: 3, meadow: 4 } as const;
export type Land = (typeof Land)[keyof typeof Land];

/** Sides of a tile, added to each other. */
export const Side = { left: 1, right: 2, up: 4, down: 8 } as const;

/**
 * The land of a tile: its kind, and on which sides of it greener land follows (`Side`). An edge is always seen on the barer one of two tiles: there stand the trees of the forest beside it, and there the
 * grass becomes thin. Of two kinds of greener open land around a tile only the greenest counts.
 */
export interface Ground {
    readonly kind: Land;
    readonly trees: number;
    readonly greener?: { readonly kind: Land; readonly sides: number };
    /** Does it lie in the warm belt? The game has another forest there, with coasts of its own. */
    readonly is_warm?: boolean;
}
export const IN_FOREST: Ground = { kind: Land.forest, trees: 0 }, IN_WARM_FOREST: Ground = { ...IN_FOREST, is_warm: true };
/** The rows of the warm belt, from 43 degrees north to 15 south. A few tiles of its forest lie farther south. */
const WARM_BELT = { first: 336, last: 743 };

export const from_base64 = (text: string): u8[] => Array.from(atob(text), (c) => u8(c.charCodeAt(0)));

/** Row by row, a byte for each tile. @unsaved it never changes */
let world: Uint8Array | undefined;
const kinds = (): Uint8Array => world ??= read_tiles(from_base64(LAND), LAND_WIDTH, LAND_HEIGHT, LAND_KINDS);

/** On the right of the last column of the world the first one follows. */
const kind_at = (x: s16, y: s16): Land => kinds()[mul16(Math.min(Math.max(y, 0), LAND_HEIGHT - 1), LAND_WIDTH) + irem16(s16(x + LAND_WIDTH), LAND_WIDTH)] as Land;

/** Each ground once, by its parts as bits: there are some hundreds, and the view asks for 576 at every step. @unsaved they never change */
const grounds: (Ground | undefined)[] = [];

/** The land of this tile of the world; of a coast, the piece of land on it. */
export function ground_at(x: s16, y: s16): Ground {
    const kind = kind_at(x, y), is_warm = y >= WARM_BELT.first && y <= WARM_BELT.last;
    if (kind === Land.forest) {
        return is_warm ? IN_WARM_FOREST : IN_FOREST;
    }
    const left = kind_at(s16(x - 1), y), right = kind_at(s16(x + 1), y), above = kind_at(x, s16(y - 1)), below = kind_at(x, s16(y + 1));
    const sides_with = (one: Land): number => (left === one ? Side.left : 0) + (right === one ? Side.right : 0) + (above === one ? Side.up : 0) + (below === one ? Side.down : 0);
    const trees = sides_with(Land.forest), greenest = Math.max(left, right, above, below) as Land, sides = greenest > kind ? sides_with(greenest) : 0;
    const parts = (is_warm ? 1 : 0) + 2 * (trees + 0x10 * (sides + 0x10 * (kind + 8 * greenest)));
    return grounds[parts] ??= sides === 0 ? { kind, trees, is_warm } : { kind, trees, greener: { kind: greenest, sides }, is_warm };
}
