// The hero's items: what they are, putting them on, and using them (info_options.md section 2).
import { G, g } from "../../gen/globals.ts";
import type { ItemId } from "../../gen/ids.ts";
import { ID_NONE, INVENTORY_SIZE } from "../../gen/limits.ts";
import type { Item } from "../../gen/types.ts";
import { file_close, file_read, file_seek } from "../../kl/fileio/file.ts";
import { int_abs, rand_n } from "../../kl/math.ts";
import { snd_sfx_silence } from "../../kl/snd/effects.ts";
import { text_put_space, text_puts, text_set_pos } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { ds } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { noteText } from "../../machine/text_trace.ts";
import { idiv16, imul16, irem16, s16, s32, shl16, u16, u8, udiv16, urem16 } from "../../x86/int.ts";
import { fleet_count_mates } from "../core/crew.ts";
import { hero_knows_instruments, is_instrument, wear_instrument, worn_instrument } from "../core/instrument.ts";
import { pal_select_time_of_day } from "../core/daylight.ts";
import { file_open_or_exit } from "../core/files.ts";
import { inventory_count_items, items_by_name } from "../core/lists.ts";
import { menu_load, text_print_message } from "../core/messages.ts";
import { text_print_ours } from "../core/our_texts.ts";
import { item_ptr, person_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { item_use_treasure_map } from "../sea/map_views.ts";
import { sea_wheel_position } from "../sea/wheel_position.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { choose_from_list, List } from "../ui/list.ts";
import { ui_yes_no } from "../ui/menu.ts";
import { kao_draw_discovery } from "../ui/portraits.ts";
import { ui_person_say, ui_small_msg_window } from "../ui/talk.ts";
import { ui_open_window, ui_window_close } from "../ui/window.ts";
import { GRADES, GRADES_MENU } from "./discovery_card.ts";
import { menu_at_tabs } from "./panel_menus.ts";

/** item_t.kind: the lower four bits, and whether the hero wears it. */
const KIND = 0x0F, WORN = 0x10;
const Kind = { heavy_sword: 3, shield: 4, protector: 5, armor: 6, instrument: 7, aid: 8, emergency: 9, map: 12 } as const;

const ITEM_TEXT_SIZE = 0xAC; // in ITEM.MES
const FIRST_PICTURE = 99; // for kao_draw_discovery

/** Opens the small window for a message, waits for a key and closes it. */
function say(...messages: readonly u16[]): void {
    ui_small_msg_window();
    messages.forEach((id) => text_print_message(id));
    ui_wait_key_caret();
    ui_window_close();
}

// ------------------------------------------------------------ what it is
const ATTACK = 1371, DEFENSE = 1372; // messages

/**
 * Writes everything about an item into an open window: name, kind, picture, description, and how good a weapon or an armour is, D to A. `worn`: 1 to
 * say as well if the hero wears it.
 * @addr 1E5F:B5F4
 */
export function item_draw_info(item: ItemId, worn: s16): void {
    withBuffer(ITEM_TEXT_SIZE + 2 * GRADES + 0x100, (text) => {
        const fd = file_open_or_exit(G.str_item_mes);
        const from = s32(item * ITEM_TEXT_SIZE);
        file_seek(fd, from, 0);
        file_read(fd, text, ITEM_TEXT_SIZE);
        file_close(fd);
        noteText(text, ITEM_TEXT_SIZE, { kind: "file", file: "ITEM.MES", from });

        const record = item_ptr(item);
        const kind = record.kind & KIND;
        g.text_left = 14;
        g.text_right = 58;
        text_set_pos(16, 144);
        text_printf(G.fmt_item_title, record.name, g.item_type_name_ptrs(kind));
        kao_draw_discovery(16, 192, record.picture + FIRST_PICTURE);
        if (worn !== 0 && (record.kind & WORN || worn_instrument() === item)) {
            text_puts(G.str_item_in_use);
        }
        const grades = u16(text + ITEM_TEXT_SIZE);
        menu_load(GRADES_MENU, grades, u16(grades + 2 * GRADES));
        text_set_pos(16, 168);
        if (kind <= Kind.heavy_sword) {
            text_print_message(ATTACK, ds.rd16(grades + 2 * attack_grade(record.stat)));
        }
        if (kind === Kind.armor) {
            text_print_message(DEFENSE, ds.rd16(grades + 2 * defense_grade(record.stat)));
        }
        text_puts(G.str_item_end);
        g.text_right = 56;
        g.text_line_height = 16;
        g.text_left = 26;
        text_set_pos(26, 176);
        text_puts(text);
        g.text_line_height = 18;
    });
}

/** How good it is: 0 to 4 for D, C, B, A and the best. */
const attack_grade = (stat: u8): number => (stat >= 35 ? 4 : idiv16(s16(stat - 5), 6));
const defense_grade = (stat: u8): number => (stat > 40 ? 4 : idiv16(s16(stat - 10), 10)); // not a table size

/** Opens a window about an item; the caller closes it. `worn`: see item_draw_info. @addr 1E5F:B757 */
export function item_info_window(item: ItemId, worn: s16): void {
    ui_open_window(12, 128, 48, 176, 1);
    item_draw_info(item, worn);
}

// ------------------------------------------------------------ putting it on
const CANNOT_EQUIP = 148, TAKEN_OFF = 339, PUT_ON = 378; // messages
/** One item of each group can be worn: a weapon, a shield, an armour. */
const GROUPS = 3;

/** Which group an item belongs to. Undefined: it can't be worn. */
function group_of(item: Item): 0 | 1 | 2 | undefined {
    const kind = item.kind & KIND;
    return kind <= Kind.heavy_sword ? 0 : kind <= Kind.protector ? 1 : kind === Kind.armor ? 2 : undefined;
}

/** "Will you put it on?" True: YES. After YES the game waits for another key, while its question is still there; not with option `equip_extra_key`. */
function will_put_on(): boolean {
    ui_small_msg_window();
    text_print_message(PUT_ON);
    if (!ui_yes_no()) {
        ui_window_close();
        return false;
    }
    if (!opt.equip_extra_key) {
        ui_wait_key_caret();
    }
    ui_window_close();
    return true;
}

/** Option `wheel_position`: Equip with an instrument, a fourth kind beside the three groups. Only if the hero knows Celestial Navigation, else he is told so; taking it off always works. */
function equip_instrument(item: ItemId): void {
    if (worn_instrument() === item) {
        say(TAKEN_OFF);
        wear_instrument(ID_NONE);
    } else if (!hero_knows_instruments()) {
        ui_small_msg_window();
        text_print_ours("equip_needs_skill");
        ui_wait_key_caret();
        ui_window_close();
        return;
    } else if (will_put_on()) {
        wear_instrument(item);
    }
    sea_wheel_position(true);
}

/**
 * Item > Equip: takes off what the hero wears, or asks if he wants to put it on. Then it takes the place of the one that he wore. After YES the game waits
 * for another key, while its question is still there; not with option `equip_extra_key`. Option `wheel_position`: an instrument, too.
 * @addr 1E5F:B795
 */
export function item_equip(item: ItemId): void {
    const record = item_ptr(item);
    const group = group_of(record);
    if (group === undefined) {
        if (!opt.wheel_position || !is_instrument(item)) {
            say(CANNOT_EQUIP);
        } else {
            equip_instrument(item);
        }
        return;
    }
    if (record.kind & WORN) {
        say(TAKEN_OFF);
        record.kind &= ~WORN;
        return;
    }
    if (!will_put_on()) {
        return;
    }

    const worn: ItemId[] = Array.from({ length: GROUPS }, () => ID_NONE);
    for (let i = 0; i < INVENTORY_SIZE; i++) {
        const other = g.inventory(i);
        if (other === ID_NONE || (item_ptr(other).kind & WORN) === 0) {
            continue;
        }
        item_ptr(other).kind &= ~WORN;
        const its_group = group_of(item_ptr(other));
        if (its_group !== undefined) {
            worn[its_group] = other;
        }
    }
    worn[group] = item;
    for (const one of worn) {
        if (one !== ID_NONE) {
            item_ptr(one).kind |= WORN;
        }
    }
}

// ------------------------------------------------------------ using it
/** "This item cannot be used here", in words for its kind. @addr 1E5F:B8F4 */
export function item_cannot_use_here(kind: u8): void {
    say(kind === Kind.shield ? 1386 : kind === Kind.armor ? 1387 : kind <= Kind.armor ? 1385 : 1388);
}

/** g.weather: the lower four bits say what weather it is. */
const WEATHER = 0x0F, STORM = 1, RATS = 0x10, SCURVY = 0x20;

/**
 * The Pocket Watch shows the time. In the original the minutes are 0, 30 or 60 in place of 0, 20 or 40, and the afternoon begins at 8:00: at 10:40
 * A.M. it says "10:60 PM". Option `pocket_watch_time` corrects both. Option `clock_24h`: the hours from 0 to 23, without AM and PM; the minutes as before.
 * @addr 1E5F:B943
 */
export function item_use_pocket_watch(): void {
    ui_small_msg_window();
    const tick = g.time_tick; // 3 in an hour
    const hour = urem16(udiv16(tick, 3), 12) || 12;
    const [minutes, noon] = opt.pocket_watch_time ? [20, 36] : [30, 24];
    if (opt.clock_24h) {
        text_print_ours("clock", udiv16(tick, 3), urem16(tick, 3) * minutes);
    } else {
        text_printf(G.fmt_pocket_watch, hour, urem16(tick, 3) * minutes, tick < noon ? G.str_am : G.str_pm);
    }
    ui_wait_key_caret();
    ui_window_close();
}

/** "We can see far!" @addr 1E5F:B9A7 */
export function item_use_telescope(): void {
    say(368);
}

/** "Meow!" @addr 1E5F:B9C0 */
export function item_use_cat(): void {
    say(369);
}

const WATCH = 23, CAT = 25, LAST_TOOL = 28; // items

/** Uses a watch, a telescope or a cat. Letters of marque and tax permits can't be used. `record`: that of the item. @addr 1E5F:B9D9 */
export function cmd_item_use_tool(item: ItemId, record: Item): void {
    if (item < WATCH || item > LAST_TOOL) {
        item_cannot_use_here(record.kind & KIND);
    } else if (item === WATCH) {
        item_use_pocket_watch();
    } else if (item === CAT) {
        item_use_cat();
    } else {
        item_use_telescope();
    }
}

/** Rat Poison: the rats on board are gone, if there were any. @addr 1E5F:BA1D */
export function item_use_rat_poison(): void {
    cure(RATS, 370, 371);
}

/** Lime Juice: the crew has no scurvy any more. @addr 1E5F:BAA6 */
export function item_use_lime_juice(): void {
    cure(SCURVY, 375, 376);
}

/** Takes away one of the troubles at sea and says so, or that nothing happens. */
function cure(trouble: u8, gone: u16, nothing: u16): void {
    ui_small_msg_window();
    const had = (g.weather & trouble) !== 0;
    if (had) {
        g.weather &= ~trouble;
    }
    text_print_message(had ? gone : nothing);
    ui_wait_key_caret();
    ui_window_close();
}

/** Balm: a storm ends, and for the next 10 to 15 days there is none. @addr 1E5F:BA49 */
export function item_use_balm(): void {
    ui_small_msg_window();
    if ((g.weather & WEATHER) === STORM) {
        g.weather &= ~WEATHER;
        pal_select_time_of_day();
        const night = g.time_tick < 12 || g.time_tick >= 60; // not a table size
        text_print_message(night ? 372 : 373);
        gameEvent?.({ kind: "weatherEnded", weather: "storm" });
        snd_sfx_silence();
    } else {
        text_print_message(374);
    }
    g.balm_days = u8(rand_n(6) + 10);
    ui_wait_key_caret();
    ui_window_close();
}

const RAT_POISON = 41, BALM = 42, LIME_JUICE = 43; // items

/** Uses an emergency item, and then it is gone. The unknown ones are used up too, without any effect. `record`: that of the item. @addr 1E5F:BAD2 */
export function item_use_emergency(item: ItemId, record: Item): void {
    switch (item) {
        case RAT_POISON:
            item_use_rat_poison();
            break;
        case BALM:
            item_use_balm();
            break;
        case LIME_JUICE:
            item_use_lime_juice();
            break;
        default:
            item_cannot_use_here(record.kind & KIND);
    }
    for (let i = 0; i < INVENTORY_SIZE; i++) {
        if (g.inventory(i) === item) {
            g.set_inventory(i, ID_NONE);
            gameEvent?.({ kind: "itemUsedUp", item });
            break;
        }
    }
}

const CELESTIAL_NAVIGATION = 0x10; // person_t.skills
const WOMAN = 0x10; // person_t.nation_flags

/**
 * The hero can't do it himself: which mate does? Returns 1 if the player chose one who can, 0 if he gives up. Without mates the list is empty, and Enter chooses who was first in the last one: option
 * `instrument_without_mates`. @addr 1E5F:BB1C
 */
export function item_pick_celestial_mate(): s16 {
    for (;;) {
        const mate = choose_from_list(List.mate, fleet_count_mates());
        if (mate === undefined) {
            return 0;
        }
        if (person_ptr(u8(mate)).skills & CELESTIAL_NAVIGATION) {
            return 1;
        }
        say(755);
    }
}

/** The world is 2160 tiles around, 6 for each degree. See sea/position.ts. */
const WORLD_W = 2160, HALF_WORLD = 1080, EDGE_EAST_OF_GREENWICH = 0x7BD, EQUATOR_Y = 640;
const North = 126, South = 127, East = 128, West = 129; // messages; not a table size

/**
 * A quadrant, sextant or theodolite: the fleet's latitude and longitude, as exactly as the instrument can measure. Who hasn't learned it needs a mate,
 * or takes a guess that is up to 100 degrees wrong. In a port it doesn't work. `record`: the instrument.
 * @addr 1E5F:BB6F
 */
export function item_use_instrument(record: Item): void {
    if (g.cur_port !== ID_NONE) {
        say(756);
        return;
    }
    let mistake: s16 = 0;
    if ((g.hero.skills & CELESTIAL_NAVIGATION) === 0) {
        const has_mates = !opt.instrument_without_mates || fleet_count_mates() > 0;
        if (has_mates) {
            say(757);
        }
        if (!has_mates || !item_pick_celestial_mate()) {
            ui_person_say(g.hero_id);
            const woman = (g.hero.nation_flags & WOMAN) !== 0;
            text_print_message(woman ? 758 : 759);
            text_print_message(woman ? 760 : 761);
            ui_wait_key_caret();
            ui_window_close();
            mistake = s16(rand_n(100) + 1);
        }
    }
    const step = record.stat; // in degrees
    const to_east = irem16(s16(g.hero_fleet.x + EDGE_EAST_OF_GREENWICH), WORLD_W);
    const [side, tiles]: [u16, s16] = to_east > HALF_WORLD ? [West, s16(WORLD_W - to_east)] : [East, to_east];
    const to_north = s16(EQUATOR_Y - g.hero_fleet.y);
    const longitude = s16(imul16(idiv16(tiles, u16(step * 6)), step));
    const latitude = s16(imul16(idiv16(s16(shl16(int_abs(to_north), 3)), u16(step * 57)), step));
    ui_small_msg_window();
    text_print_message(to_north < 0 ? South : North, s16(latitude + mistake));
    text_put_space();
    text_print_message(side, s16(longitude + mistake));
    text_puts(G.str_position_end);
    ui_wait_key_caret();
    ui_window_close();
}

/** @addr 1E5F:BCCC */
export function item_use_map(item: ItemId): void {
    item_use_treasure_map(item);
}

/** Item > Use. @addr 1E5F:BCD4 */
export function item_use(item: ItemId): void {
    const record = item_ptr(item);
    switch (record.kind & KIND) {
        case Kind.instrument:
            item_use_instrument(record);
            break;
        case Kind.aid:
            cmd_item_use_tool(item, record);
            break;
        case Kind.emergency:
            item_use_emergency(item, record);
            break;
        case Kind.map:
            item_use_map(item);
            break;
        default:
            item_cannot_use_here(record.kind & KIND);
    }
}

const EQUIP_OR_USE = 33; // MENU.DAT
const EQUIP = 0, USE = 1;

/**
 * Info > Item: the list of the items; for the chosen one its card, with Equip and Use. Until Esc. When the last item has been used up, the empty list comes
 * once more, and Enter chooses the last item again, which still works. Option `last_item_again` corrects that.
 * @addr 1E5F:BD2B
 */
export function item_cmd_menu(): void {
    withBuffer(4 + 0x100, (commands) => {
        for (;;) {
            const count = items_by_name(inventory_count_items());
            if (count === 0 && opt.last_item_again) {
                return;
            }
            menu_load(EQUIP_OR_USE, commands, u16(commands + 4));
            const chosen = choose_from_list(List.item, count);
            if (chosen === undefined) {
                return;
            }
            const item = u8(chosen);
            item_info_window(item, 1);
            const command = menu_at_tabs(264, 2, commands);
            ui_window_close();
            if (command === EQUIP) {
                item_equip(item);
            } else if (command === USE) {
                item_use(item);
            }
        }
    });
}
