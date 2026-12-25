// The end of a month and of a year (core.md section 2).
import { G, g } from "../../gen/globals.ts";
import type { ItemId } from "../../gen/ids.ts";
import { ID_NONE, INVENTORY_SIZE, MATES_MOST, NATION_NONE, PERSONS, WAITRESSES } from "../../gen/limits.ts";
import type { Person } from "../../gen/types.ts";
import { file_close, file_read_far_at } from "../../kl/fileio/file.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { uint_min } from "../../kl/math.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { s16, s32, u16, u32, u8, urem16 } from "../../x86/int.ts";
import { lmul } from "../../x86/longmath.ts";
import { opt } from "../options.ts";
import { bank_month_ends } from "../port/bank.ts";
import { sea_draw_year } from "../sea/date_panel.ts";
import { fleet_monthly_commanders, fleet_monthly_rival_ship, fleet_refill_convoy, fleet_refill_merchant, fleet_refill_voyaging } from "../world/fleet_refill.ts";
import { nation_monthly_relations, nation_monthly_royal_aid, nation_monthly_strategy, time_national_power } from "../world/nations.ts";
import { sailor_monthly_regenerate, time_rival_growth } from "../world/persons.ts";
import { port_monthly_economy } from "../world/ports.ts";
import { bookkeeper_says } from "./crew.ts";
import { royal } from "../port/royal_terms.ts";
import { Ending } from "./ending.ts";
import { file_open_or_exit } from "./files.ts";
import { WINDS } from "./newgame.ts";
import { person_ptr, waitress_ptr } from "./tables.ts";

const MARCH = 2, HALF_A_YEAR = 6;
/** The Tax Free Permits of the six nations. */
const FIRST_PERMIT: ItemId = 35;

/**
 * At the end of March and of September: the winds of summer or winter, and the hero's Tax Free Permits expire. Option `royal_missions`: one that his
 * ruler gave him with a title only the next time. @addr 0FC4:77CE
 */
export function time_season_change(): void {
    if (urem16(g.month, HALF_A_YEAR) !== MARCH) {
        return;
    }
    const fd = file_open_or_exit(G.str_windcur_dat);
    file_read_far_at(fd, u16(g.wind_table_ptr >>> 16), u16(g.wind_table_ptr), WINDS, g.month === MARCH ? 0 : WINDS);
    file_close(fd);
    for (let i = 0; i < INVENTORY_SIZE; i++) {
        const item = g.inventory(i);
        if (item >= FIRST_PERMIT && item < FIRST_PERMIT + NATION_NONE && !royal.lasting.includes(item)) {
            g.set_inventory(i, ID_NONE);
            gameEvent?.({ kind: "permitExpired", item });
        }
    }
    royal.lasting = [];
}

/** New ships and commanders for the fleets, and what the rulers have for the hero. @addr 0FC4:89FE */
export function time_fleet_formation(): void {
    fleet_refill_merchant();
    fleet_refill_convoy();
    fleet_refill_voyaging();
    fleet_monthly_commanders();
    nation_monthly_royal_aid();
}

/** @addr 0FC4:8A13 */
export function calendar_monthly_nations(): void {
    time_national_power();
    nation_monthly_strategy();
    nation_monthly_relations();
    time_fleet_formation();
}

// ------------------------------------------------------------ wages
const NOT_PAID = 0x80; // person_t.nation_flags
const BAD_WEATHER = 0x0F; // g.weather
const MOST_LOYAL = 100;
const Says = { not_enough: 572, paid: 574 } as const; // messages

/** The best of somebody's eight abilities: that's what he thinks he is worth. */
const worth_of = (person: Person): u8 => Math.max(
    person.leadership, person.seamanship, person.knowledge, person.intuition, person.courage, person.swordplay, person.charm, person.luck) as u8;

/**
 * The hero pays his mates, or nobody if he hasn't got enough for all of them. Either way each mate becomes more loyal if he should earn more than he
 * thinks he is worth, with the hero's Leadership on top, and less loyal if not; but who would fall below 0 has 100 then (option `wage_loyalty_wrap`),
 * and who has 100 keeps it. Only at sea somebody tells the hero about it.
 * @addr 0FC4:8DB6
 */
export function sailor_monthly_wages(): void {
    const mates: { readonly mate: Person; readonly wage: u8 }[] = []; // wages in tens of gold
    for (let i = 0; i < MATES_MOST; i++) {
        if (g.mate_roster(i) !== ID_NONE) {
            mates.push({ mate: person_ptr(g.mate_roster(i)), wage: g.mate_wages(i) });
        }
    }
    const wages = u32(lmul(mates.reduce((sum, { wage }) => sum + wage, 0), 10));
    const is_paid = s32(g.gold) >= s32(wages);
    if (is_paid) {
        g.gold = u32(g.gold - wages);
    } else {
        for (const { mate } of mates) {
            mate.nation_flags |= NOT_PAID;
        }
    }
    for (const { mate, wage } of mates) {
        if (mate.loyalty === MOST_LOYAL) {
            continue;
        }
        const loyalty = s16(mate.loyalty + 2 * wage - worth_of(mate) + g.hero.leadership);
        mate.loyalty = opt.wage_loyalty_wrap && loyalty < 0 ? 0 : u8(uint_min(u16(loyalty), MOST_LOYAL));
    }
    if (wages !== 0) {
        gameEvent?.({ kind: "wagesPaid", gold: is_paid ? s32(wages) : 0, owed: is_paid ? 0 : s32(wages) });
    }
    if ((g.weather & BAD_WEATHER) === 0 && wages !== 0 && g.cur_port === ID_NONE) {
        mouse_hide();
        bookkeeper_says(is_paid ? Says.paid : Says.not_enough, wages);
        g.text_right = 80;
        mouse_show();
    }
}

/** People: those without a job, the rivals, the hero's mates. @addr 0FC4:8F1C */
export function calendar_monthly_maintenance(): void {
    sailor_monthly_regenerate();
    time_rival_growth();
    fleet_monthly_rival_ship();
    sailor_monthly_wages();
}

// ------------------------------------------------------------
/** Everything that happens at the end of a month. The next one begins with its first day. @addr 0FC4:8F2D */
export function calendar_month_end(): void {
    if (g.exit_code !== 0) {
        return;
    }
    time_season_change();
    bank_month_ends();
    port_monthly_economy();
    calendar_monthly_nations();
    calendar_monthly_maintenance();
    g.resume_date.day = 0;
}

const LAST_YEAR = 1553 - 1501; // game_date_t.year

/** A new year: everybody is a year older. After 1553 the hero's story is over. @addr 0FC4:5FD4 */
export function calendar_year_end(): void {
    g.resume_date.month = 0;
    g.date.year = u8(g.date.year + 1);
    if (g.date.year > LAST_YEAR) {
        g.exit_code = Ending.retirement;
    }
    sea_draw_year();
    for (let i = 0; i < PERSONS.count; i++) {
        person_ptr(i).age = u8(person_ptr(i).age + 1);
    }
    for (let i = 0; i < WAITRESSES.count; i++) {
        waitress_ptr(i).age = u8(waitress_ptr(i).age + 1);
    }
}
