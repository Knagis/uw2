// A saved game with five ships from the ruler in the dock (option `ruler_ships`), as the port writes it: Ali before the palace of Istanbul. The decomp repo's tools/port/tests/ruler_ships.py lets the original's
// code load it and use the ships.
//   node test/ruler_ships_save.ts        writes KOUKAI2.DAT to the standard output; the game is in the first slot
import { MenuOf, save } from "../scripts/bot/hands.ts";
import { capital } from "../scripts/bot/palace.ts";
import { g } from "../src/game/gen/globals.ts";
import type { PortId } from "../src/game/gen/ids.ts";
import { fame_ptr } from "../src/game/main_exe/core/tables.ts";
import { own_nation } from "../src/game/main_exe/port/controller.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import type { u16, u8 } from "../src/game/x86/int.ts";
import { game, move_to, options_off } from "./bot_game.ts";
import { into } from "./guild_game.ts";

const SHIP_AID = 3, DUKE = 9, STORIES = 0x42; // item of the menu; title; g.options: the end for a Duke, and the hero's own story
/** The names of the ships, with the fame by which he gets them: two for each pair of titles, a Nao, a Sloop, a Flemish Galleon, La Reale and a Galleon. */
const SHIPS = [["Nao", "trade"], ["Sloop", "piracy"], ["Flemish", "piracy"], ["Reale", "adventure"], ["Galleon", "trade"]] as const;

export function ruler_ships_save(): Uint8Array {
    const file = game(["ruler_ships"], function* (h) {
        move_to(capital() as PortId);
        g.options = (g.options & ~STORIES) as u8;
        const fame = fame_ptr(g.hero_id);
        fame.set_nation_fame(own_nation(), 150 as u8);
        fame.title = 1 as u8;
        yield* into(h, Building.palace);
        fame.title = DUKE as u8;
        for (const [name, kind] of SHIPS) {
            Object.assign(fame, { trade: 0, piracy: 0, adventure: 0, [kind]: 1000 as u16 });
            yield* h.choose(MenuOf.palace, SHIP_AID);
            yield* h.answer({ name });
        }
        yield* h.leave();
        yield* save(h);
    });
    options_off();
    return file;
}

if (import.meta.main) {
    process.stdout.write(ruler_ships_save());
}
