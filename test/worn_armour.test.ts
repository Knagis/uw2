// Option `duel_armour_sum`: the one way to two worn armours. Joao's friend Pietro brings Poseidon's Staff to Massawa, and with 20 items it comes in place of the last one, worn or not.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import type { HeroId, ItemId, PortId } from "../src/game/gen/ids.ts";
import { ID_NONE, INVENTORY_SIZE } from "../src/game/gen/limits.ts";
import { duel_arms, duel_setup_equipment } from "../src/game/main_exe/battle/duel_rules.ts";
import { snr_open_files } from "../src/game/main_exe/core/files.ts";
import { game_set_hero_record_ptrs } from "../src/game/main_exe/core/hero.ts";
import { item_ptr, person_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { u8 } from "../src/game/x86/int.ts";
import { game, listen, move_to, options_off } from "./bot_game.ts";
import { NOON } from "./guild_game.ts";

afterEach(options_off);

const JOAO: HeroId = 0, MASSAWA: PortId = 74, STAFF: ItemId = 0x62;
const CHAIN_MAIL: ItemId = 17, PLATE_MAIL: ItemId = 19, BALM: ItemId = 40;
const KIND = 0x0F, WORN = 0x10, ARMOUR = 6; // item_t.kind

test("option duel_armour_sum: a story takes the armour that the hero wears, and it still counts when he has bought it again", () => {
    game([], function* (h) {
        yield* h.leave();
        const { fleet } = g.hero;
        g.hero_id = JOAO;
        person_ptr(JOAO).fleet = fleet;
        supply_ptr(0).captain = JOAO;
        game_set_hero_record_ptrs();
        snr_open_files();
        move_to(MASSAWA);
        [g.snr_hero.section, g.snr_hero.subsection] = [3, 12];
        for (let place = 0; place < INVENTORY_SIZE; place++) {
            g.set_inventory(place, BALM);
        }
        const last = INVENTORY_SIZE - 1, chain_mail = item_ptr(CHAIN_MAIL), plate_mail = item_ptr(PLATE_MAIL);
        assert.deepEqual([chain_mail.kind & KIND, plate_mail.kind & KIND], [ARMOUR, ARMOUR]);
        g.set_inventory(last, CHAIN_MAIL);
        chain_mail.kind |= WORN;

        g.time_tick = u8(NOON);
        const hears = listen();
        yield* h.enter(Building.market);
        assert.match(hears(), /You got a lot of stuff there, so why don't we make an exchange/);
        assert.equal(g.inventory(last), STAFF);
        assert.equal(g.inventory(last - 1), BALM);
        assert.ok(chain_mail.kind & WORN, "nobody has taken it off");

        plate_mail.kind |= WORN; // Item > Equip only takes off what the hero has
        g.set_inventory(0, PLATE_MAIL);
        const protection = (): readonly [number, number] => {
            duel_setup_equipment();
            const { armour, armour_rating } = duel_arms().hero;
            return [armour, armour_rating];
        };
        assert.deepEqual(protection(), [PLATE_MAIL, plate_mail.stat], "it doesn't count while he hasn't got it");
        g.set_inventory(1, CHAIN_MAIL); // bought again
        assert.deepEqual(protection(), [CHAIN_MAIL, plate_mail.stat + chain_mail.stat]);
        setOption("duel_armour_sum", true);
        assert.deepEqual(protection(), [PLATE_MAIL, plate_mail.stat]);
        setOption("duel_armour_sum", false);
        assert.notEqual(g.inventory(2), ID_NONE);
    });
});
