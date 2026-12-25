// The cards of ships and persons in the menus Fleet (F1) and Info (F3), and in battles; Hero Info (JohanLi's fleet-info.md).
import { G, g } from "../../gen/globals.ts";
import type { PersonId, ShipSlotId } from "../../gen/ids.ts";
import { FLEET_SHIPS, ID_NONE, MATES_MOST, SHIP_TEMPLATE_FIRST } from "../../gen/limits.ts";
import { gfx_fill_rect } from "../../kl/gfx/fill.ts";
import { gfx_put_planar_far } from "../../kl/gfx/planar.ts";
import { int_abs } from "../../kl/math.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { text_columns, text_puts, text_set_pos, text_set_x } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { ds } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { idiv16, mul16, s16, u16, u8 } from "../../x86/int.ts";
import { ldiv, lrem } from "../../x86/longmath.ts";
import { person_list_hero_and_crew } from "../core/crew.ts";
import { menu_load, text_print_message } from "../core/messages.ts";
import { fame_ptr, person_ptr, ship_ptr, ship_slot_ptr, ship_type_ptr, supply_ptr } from "../core/tables.ts";
import { gfx_draw_long_bar_frame, gfx_draw_short_bar_frame, gfx_fill_long_bar, gfx_fill_short_bar, gfx_set_bar_colors } from "../ui/bars.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { choose_from_list, List } from "../ui/list.ts";
import { pic_draw_ship } from "../ui/pictures.ts";
import { gfx_draw_sailor_portrait } from "../ui/portraits.ts";
import { text_printf_red } from "../ui/red_value.ts";
import { ui_draw_frame } from "../ui/window.ts";
import { sailors_at_work } from "./crew_split.ts";
import { draw_figurehead } from "./ship_card.ts";
import { fleet_count_active_ships, GUN_KIND, helm_in_red, is_ship, lookouts_in_red, ship_cargo_used, ship_nominal_speed, ship_total_load } from "./ships.ts";

/** The column of the cards, left of the list where the player chooses. In a battle it's 6. */
export const CARD_COLUMN = 15;
const CARD_Y = 32, CARD_W_COLS = 43;
/** Between the left and the right half of a card: a red line. */
const LINE_COLOR = 2, LINE_H = 224;
const BAR_FILLED = 2, BAR_EMPTY = 1; // colours

// ------------------------------------------------------------ ships
const Ship = { name: 884, captain: 885, guns: 887, guns_of: 888, min_sailors: 891, load: 892, percent: 893, speed: 894, bar: 895 } as const; // messages

const BARS_MENU = 41; // in MENU.DAT: what the bars are called
const BARS = 7;

/** The pictures of water, food, lumber and shot in g.frame_gfx. */
const STORES = 0x20D0, STORE_SIZE = 0x100;

/** Water, food, lumber and shot, beside their pictures. */
function draw_stores(x_col: s16, stores: readonly u16[]): void {
    stores.forEach((amount, n) => {
        const [x, y] = [s16(x_col + 7 * (n & 1)), 40 * (n >> 1) + 48];
        gfx_put_planar_far(u16(x + 26), u16(y), 2, 32, 0, u16(STORES + n * STORE_SIZE), mem_get_seg(g.frame_gfx));
        text_set_pos(s16(x + 28), s16(y + 16));
        text_printf(G.fmt_ship_info_supply, amount);
    });
}

/**
 * Everything about a ship in the fleet, in a frame from column x_col on. Option `helm_shown_red`: too few at the helm in red; `lookouts_shown_red`: more than 12 on lookout in red.
 * @addr 0FC4:C1D5
 */
export function fleet_ship_info_card(slot: ShipSlotId, x_col: s16): void {
    withBuffer(2 * BARS + 0x100, (labels) => {
        menu_load(BARS_MENU, labels, u16(labels + 2 * BARS));
        const [place, supply] = [ship_slot_ptr(slot), supply_ptr(slot)];
        const captain = person_ptr(supply.captain);
        const ship = ship_ptr(place.ship);
        const type = ship_type_ptr(ship.type);
        const load = u16(ship_total_load(slot));
        const bars: readonly (readonly [value: u16, most: u16])[] = [
            [place.durability, place.max_durability], [place.turn, type.turn], [place.power, type.power], [place.sailors, ship.max_sailors],
            [supply.morale, 100], [u16(ship_cargo_used(slot)), ship.max_cargo], [load, type.capacity], // not a table size
        ];

        ui_draw_frame(u16(x_col), CARD_Y, CARD_W_COLS, 336, 0);
        pic_draw_ship(u16(x_col + 2), 48, ship.type);
        text_puts(G.str_ship_info_colors);
        if (supply.figurehead !== 0) {
            draw_figurehead(u16(x_col + 19), 48, supply.figurehead);
        }
        draw_stores(x_col, [u16(idiv16(s16(supply.water), 10)), u16(idiv16(s16(supply.food), 10)), supply.lumber, supply.shot]);
        gfx_fill_rect(u16(x_col + 21), 128, 1, LINE_H, LINE_COLOR);

        const left = s16(x_col + 2);
        g.text_left = u16(left);
        const name = u16(ship.name);
        text_set_pos(s16(left + 8 - idiv16(s16(text_columns(name)), 2)), 152);
        text_print_message(Ship.name, name);
        text_set_pos(left, 170);
        text_printf(G.fmt_ship_info_type, ship_ptr(u8(ship.type + SHIP_TEMPLATE_FIRST)).name);
        text_set_pos(left, 188);
        text_print_message(Ship.captain, captain.given_name);
        text_set_pos(s16(left + 10), 204);
        text_printf(G.fmt_ship_info_captain, captain.family_name);
        text_set_pos(left, 220);
        const gun_kind = place.status & GUN_KIND;
        text_print_message(Ship.guns, g.gun_names(gun_kind));
        g.text_left = u16(left + 1);
        text_set_pos(s16(left + 11), 236);
        if (gun_kind !== 0) {
            text_print_message(Ship.guns_of, place.guns, ship.max_guns);
        }
        g.text_left = u16(left);

        const { helm, lookout, combat } = sailors_at_work(place.sailors, supply);
        text_set_pos(left, 252);
        text_print_message(Ship.min_sailors, type.min_sailors);
        text_set_pos(left, 268);
        text_printf_red([helm_in_red(slot)], G.fmt_ship_info_helm, helm);
        text_set_pos(left, 284);
        text_printf_red([lookouts_in_red(lookout)], G.fmt_ship_info_lookout, lookout);
        text_set_pos(left, 300);
        text_printf(G.fmt_ship_info_combat, combat);
        text_set_pos(left, 316);
        text_print_message(Ship.load);
        text_print_message(Ship.percent, ldiv(mul16(load, 100), type.capacity));
        text_set_pos(left, 332);
        text_print_message(Ship.speed, idiv16(s16(ship_nominal_speed(slot) + 1), 2));

        gfx_set_bar_colors(BAR_FILLED, BAR_EMPTY);
        bars.forEach(([value, most], n) => {
            const y = s16(32 * n + 128);
            text_set_pos(s16(x_col + 23), y);
            text_print_message(Ship.bar, ds.rd16(labels + 2 * n), value, most);
            gfx_draw_long_bar_frame(s16(x_col + 25), s16(y + 20));
            gfx_fill_long_bar(s16(x_col + 25), s16(y + 20), s16(ldiv(mul16(value, 100), most)));
        });
    });
}

/** The player chooses a ship of the fleet. ID_NONE: there is none, or he doesn't want to. @addr 0FC4:D735 */
export function fleet_pick_ship(): ShipSlotId {
    const ships = fleet_count_active_ships();
    return ships === 0 ? ID_NONE : u8(choose_from_list(List.ship, ships) ?? ID_NONE);
}

// ------------------------------------------------------------ persons
const Mate = { // messages
    name: 897, age: 898, rank: 899, no_rank: 900, wages: 901, sea_level: 902, sea_exp: 903, battle_level: 904, battle_exp: 905, nation: 906, skills: 907,
    grey: 908, black: 909, skill: 896, ship: 925,
} as const;
const NATION = 0x0F; // person_t.nation_flags
const ABILITIES = 7, SKILLS = 5;
const FIRST_SKILL = 0x10; // person_t.skills: Celestial Navigation; the others are the bits below

/** The ship that a mate commands, or if he has none, the one on which he sails: the hero's. Undefined: the hero has none either. */
function ship_of(person: PersonId): ShipSlotId | undefined {
    const commanded_by = (captain: PersonId): ShipSlotId | undefined => {
        let found: ShipSlotId | undefined;
        for (let slot = 0; slot < FLEET_SHIPS; slot++) {
            found = is_ship(ship_slot_ptr(slot)) && supply_ptr(slot).captain === captain ? slot : found;
        }
        return found;
    };
    return commanded_by(person) ?? commanded_by(g.hero_id);
}

/** The hero's title, or the wages of a mate. */
function write_rank_or_wages(person: PersonId): void {
    if (person === g.hero_id) {
        const { title } = fame_ptr(g.hero_id);
        text_print_message(Mate.rank);
        if (title === 0) {
            text_print_message(Mate.no_rank);
        } else {
            text_printf(G.fmt_mate_info_rank, g.noble_titles(u16(title - 1)));
        }
        return;
    }
    for (let i = 0; i < MATES_MOST; i++) {
        if (g.mate_roster(i) === person) {
            text_print_message(Mate.wages, 10 * g.mate_wages(i));
        }
    }
}

/**
 * Everything about a person, in a frame from column x_col on: name, whom he is loyal to, age, abilities, levels, skills. `own`: 1 for the hero and his
 * mates, with duty, ship, and title or wages; 0 for others, in a battle.
 * @addr 0FC4:C8D5
 */
export function fleet_draw_mate_card(person: PersonId, x_col: s16, own: s16): void {
    const [text_left, text_right] = [g.text_left, g.text_right];
    const p = person_ptr(person);
    const ship = own !== 0 ? ship_of(person) : undefined;

    ui_draw_frame(u16(x_col), CARD_Y, CARD_W_COLS, 352, 0);
    gfx_draw_sailor_portrait(u16(x_col + 2), 48, p);
    gfx_fill_rect(u16(x_col + 18), 144, 1, LINE_H, LINE_COLOR);
    g.text_left = u16(x_col + 11);
    text_set_pos(s16(x_col + 15), 48);
    text_puts(G.str_mate_info_colors);
    text_print_message(Mate.name, p.given_name, p.family_name);
    text_set_pos(s16(x_col + 11), 80);
    if (ship !== undefined) {
        text_printf(G.fmt_mate_info_post, g.post_names(p.post));
        text_print_message(Mate.ship, ship_ptr(ship_slot_ptr(ship).ship).name);
    }
    text_puts(G.str_mate_info_line);
    text_print_message(Mate.nation, g.nation_names(p.nation_flags & NATION));
    g.text_x = u16(g.text_x + 3);
    text_print_message(Mate.age, p.age);

    gfx_set_bar_colors(BAR_FILLED, BAR_EMPTY);
    [p.leadership, p.seamanship, p.knowledge, p.intuition, p.courage, p.swordplay, p.charm].forEach((ability, n) => {
        const [x, y] = [s16(x_col + 2), s16(32 * n + 144)];
        text_set_pos(x, y);
        text_printf(G.fmt_mate_info_ability, g.ability_names(u16(n)), ability);
        gfx_draw_short_bar_frame(x, s16(y + 20));
        gfx_fill_short_bar(x, s16(y + 20), ability);
    });

    /** The next lines begin in this column. */
    const indent = (column: number): void => {
        g.text_left = u16(x_col + column);
        text_set_x(s16(x_col + column));
    };
    g.text_left = u16(x_col + 20);
    text_set_pos(s16(x_col + 20), 144);
    if (own !== 0) {
        write_rank_or_wages(person);
    }
    text_print_message(Mate.sea_level, p.sea_level);
    indent(23);
    text_print_message(Mate.sea_exp, p.sea_exp);
    indent(20);
    text_print_message(Mate.battle_level, p.battle_level);
    indent(23);
    text_print_message(Mate.battle_exp, p.battle_exp);
    indent(20);
    g.text_y = u16(g.text_y + 10);
    text_print_message(Mate.skills);
    indent(21);
    for (let i = 0; i < SKILLS; i++) {
        text_print_message(Mate.grey);
        if (p.skills & (FIRST_SKILL >> i)) {
            text_print_message(Mate.black);
        }
        text_print_message(Mate.skill, g.skill_names(i));
    }
    text_print_message(Mate.grey);
    [g.text_left, g.text_right] = [text_left, text_right];
}

/** The player chooses the hero or a mate. ID_NONE: Esc. @addr 0FC4:D769 */
export function crew_pick_person(): PersonId {
    return u8(choose_from_list(List.person, person_list_hero_and_crew()) ?? ID_NONE);
}

/** Info > Mate Info: the card of each person that the player chooses, until Esc. The caller draws the view again. @addr 0FC4:D7ED */
export function fleet_mate_info_cmd(): void {
    for (let person; (person = crew_pick_person()) !== ID_NONE; ) {
        fleet_draw_mate_card(person, CARD_COLUMN, 1);
    }
}

// ------------------------------------------------------------ Hero Info
const Hero = { title: 910, coins: 911, ingots: 912, fame: 913, kind_of_fame: 914, nation: 915, hostile: 916 } as const; // messages
const FAME_MENU = 42; // in MENU.DAT
const KINDS_OF_FAME = 3, NATIONS_WITH_OPINION = 6;
const COINS_IN_INGOT = 10000;
/** fame_t.nation_fame: neither friendly nor hostile. The game shows how much more or less it is. */
const NEUTRAL = 100; // not a table size

/** Which text shows a friendship below 0: each fills four columns. */
const hostile_format = (by: s16): u16 => (by < 10 ? G.fmt_hostile_units : by === NEUTRAL ? G.fmt_hostile_hundred : G.fmt_hostile_tens);

/** The hero's gold, his fame, and how friendly the nations are, until a key is pressed. The caller draws the view again. @addr 0FC4:CCA3 */
export function fleet_draw_hero_info(): void {
    withBuffer(2 * KINDS_OF_FAME + 0x100, (kinds) => {
        menu_load(FAME_MENU, kinds, u16(kinds + 2 * KINDS_OF_FAME));
        const fame = fame_ptr(g.hero_id);
        const LEFT = 17, RIGHT = 36;
        ui_draw_frame(CARD_COLUMN, CARD_Y, 39, 168, 0);
        text_set_pos(LEFT, 48);
        text_print_message(Hero.title);
        text_set_pos(LEFT, 72);
        text_print_message(Hero.coins, lrem(g.gold, COINS_IN_INGOT));
        text_set_pos(LEFT, 88);
        text_print_message(Hero.ingots, ldiv(g.gold, COINS_IN_INGOT));
        text_set_pos(LEFT, 112);
        text_print_message(Hero.fame);
        [fame.trade, fame.piracy, fame.adventure].forEach((points, n) => {
            text_set_pos(LEFT, s16(16 * n + 136));
            text_print_message(Hero.kind_of_fame, ds.rd16(kinds + 2 * n), points);
        });
        for (let nation = 0; nation < NATIONS_WITH_OPINION; nation++) {
            text_set_pos(RIGHT, s16(16 * nation + 72));
            text_print_message(Hero.nation, g.nation_names(nation));
            const friendship = s16(fame.nation_fame(nation) - NEUTRAL);
            if (friendship < 0) {
                text_print_message(Hero.hostile);
            }
            text_printf(friendship < 0 ? hostile_format(int_abs(friendship)) : G.fmt_friendly, int_abs(friendship));
        }
        ui_wait_key_caret();
    });
}

/** Info > Hero Info. @addr 0FC4:D811 */
export function fleet_hero_info_cmd(): void {
    fleet_draw_hero_info();
}
