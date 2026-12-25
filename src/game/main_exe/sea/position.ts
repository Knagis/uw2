// Places on the world map as latitude and longitude.
import { G } from "../../gen/globals.ts";
import { int_abs } from "../../kl/math.ts";
import { text_put_space, text_puts } from "../../kl/text/console.ts";
import { idiv16, irem16, s16, shl16 } from "../../x86/int.ts";
import { text_print_message } from "../core/messages.ts";

/** The world is 2160 tiles around, 6 for each degree. */
/** The world goes around after so many tiles. */
export const WORLD_W = 2160;
const HALF_WORLD = 1080; // tiles
const TILES_PER_DEGREE = 6;
/** Tiles from the western edge of the map to the meridian of Greenwich, the other way around. */
const EDGE_EAST_OF_GREENWICH = 0x7BD;
const EQUATOR_Y = 640;

const Message = { north: 126, south: 127, east: 128, west: 129 } as const; // not a table size

/** Writes "38@N 9@W." for a tile of the world map, where @ is the font's sign for degrees. @addr 1E5F:749C */
export function text_format_lat_long(x: s16, y: s16): void {
    const to_north = s16(EQUATOR_Y - y);
    const latitude = idiv16(s16(shl16(int_abs(to_north), 3)), 57);
    text_print_message(to_north < 0 ? Message.south : Message.north, latitude);
    text_put_space();
    const to_east = irem16(s16(x + EDGE_EAST_OF_GREENWICH), WORLD_W);
    const [message, tiles] = to_east <= HALF_WORLD ? [Message.east, to_east] : [Message.west, s16(WORLD_W - to_east)];
    text_print_message(message, idiv16(tiles, TILES_PER_DEGREE));
    text_puts(G.str_lat_long_end);
}
