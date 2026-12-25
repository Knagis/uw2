// What the tests of a ruler's missions with the bot's hands have in common: the hero in the town of his capital is invited and gets a mission; and what his journal says.
import assert from "node:assert/strict";
import type { Script } from "../scripts/bot/game.ts";
import type { Hands } from "../scripts/bot/hands.ts";
import { capital, meet_ruler } from "../scripts/bot/palace.ts";
import { g } from "../src/game/gen/globals.ts";
import type { PortId } from "../src/game/gen/ids.ts";
import { host } from "../src/game/machine/host.ts";
import { fame_ptr } from "../src/game/main_exe/core/tables.ts";
import { Mission } from "../src/game/main_exe/port/job.ts";
import { journal_show } from "../src/game/main_exe/port/journal_window.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import type { u16, u8 } from "../src/game/x86/int.ts";
import { listen, move_to } from "./bot_game.ts";
import { NOON } from "./guild_game.ts";
import { Player } from "./typist.ts";

export const FAME = [4500, 3000, 20_000] as const;
const OWN_STORY = 0x40; // g.options
const ESC = 0x011B;

/** Before the door of the Palace of his own ruler at noon, with this fame and title. */
export function at_home(title: number, [trade, piracy, adventure]: readonly number[] = FAME): void {
    move_to(capital() as PortId);
    g.time_tick = NOON as u8;
    g.options = (g.options & ~OWN_STORY) as u8; // his own story doesn't let him in yet
    Object.assign(fame_ptr(g.hero_id), { trade, piracy, adventure, title });
}
/** He is invited because of such a mission, and meets his ruler. */
export function* is_asked(h: Hands, title: number, says_yes: boolean, kind: number): Script {
    yield* h.leave();
    at_home(title);
    g.snr_shared.section = 0 as u8;
    g.snr_shared.subsection = 0 as u8;
    g.set_snr_shared_flags(2, (Mission.waits | Mission.invited) as u8);
    g.set_snr_shared_vars(30 as u16, kind as u16);
    assert.ok(yield* h.enter(Building.palace));
    yield* meet_ruler(h, says_yes);
}
/** What the journal says, on its last page. */
export function journal(): string {
    const said = listen();
    host.attach(new Player(Array<number>(20).fill(ESC)));
    journal_show();
    return said();
}
