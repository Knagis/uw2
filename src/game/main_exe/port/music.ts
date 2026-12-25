import { g } from "../../gen/globals.ts";
import { PORT_SUPPLY_FIRST } from "../../gen/limits.ts";
import { snd_play_music } from "../../kl/snd/music.ts";
import type { u8 } from "../../x86/int.ts";
import { port_economy_ptr } from "../core/tables.ts";

/** One music track for each market region. */
const REGION_TRACKS: readonly u8[] = [10, 10, 10, 11, 12, 11, 11, 11, 11, 12, 13, 14, 14];
const SUPPLY_PORT_TRACK = 15;

/** The music of the port the player is in. @addr 0FC4:B3EA */
export function port_play_music(): void {
    snd_play_music(g.cur_port < PORT_SUPPLY_FIRST ? REGION_TRACKS[port_economy_ptr(g.cur_port).price_zone]! : SUPPLY_PORT_TRACK);
}
