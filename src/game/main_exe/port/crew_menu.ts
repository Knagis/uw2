// The menu of the second command button, F2: Crew. Captains, duties, sailors, wages and rations (JohanLi's fleet-info.md).
import { G, g } from "../../gen/globals.ts";
import type { PersonId, ShipSlotId } from "../../gen/ids.ts";
import { FLEET_SHIPS, ID_NONE, MATES_MOST, PERSONS } from "../../gen/limits.ts";
import type { Supply } from "../../gen/types.ts";
import { gfx_put_planar_far } from "../../kl/gfx/planar.ts";
import { uint_min } from "../../kl/math.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { text_fill_to, text_pen, text_puts, text_set_pos } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { ds } from "../../machine/mem.ts";
import { itemLabels } from "../../machine/menu_trace.ts";
import { withBuffer } from "../../machine/stack.ts";
import { plainText } from "../../machine/text_trace.ts";
import { columnX } from "../../machine/vga.ts";
import { imul16, mul16, s16, s32, u16, u32, u8, udiv16 } from "../../x86/int.ts";
import { ldiv, uldiv } from "../../x86/longmath.ts";
import { crew_say_bookkeeper_first, first_mate_says, fleet_count_mates, person_list_hero_and_crew, Post } from "../core/crew.ts";
import { menu_load, text_print_message } from "../core/messages.ts";
import { person_ptr, ship_ptr, ship_slot_ptr, supply_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { gfx_draw_short_bar_frame, gfx_fill_short_bar } from "../ui/bars.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { choose_from_list, List } from "../ui/list.ts";
import { set_hit_rect, ui_yes_no } from "../ui/menu.ts";
import { ask_number, starting_with } from "../ui/number_pad.ts";
import { type Bar, CANCELLED, Grid, ui_grid_picker, with_bars, with_held_buttons } from "../ui/picker.ts";
import { text_printf_red } from "../ui/red_value.ts";
import { ui_clear_window_text, ui_person_say } from "../ui/talk.ts";
import { ui_open_window, ui_window_close, ui_window_open } from "../ui/window.ts";
import { fair_split } from "./crew_split.ts";
import { choose_from_table, cmd_open_bottom_window, cmd_set_fleet_table_hotspots, fleet_draw_crew_list } from "./crew_table.ts";
import { cmd_redraw_map_fadein, ui_menu_place_at_tabs, with_crew_list } from "./panel_menus.ts";
import { fleet_count_active_ships, helm_in_red, is_ship, lookouts_in_red } from "./ships.ts";

/** Opens the window for a message about captains and duties. @addr 1E5F:0282 */
export function crew_duty_window_open(): void {
    ui_window_open(16, 160, 36, 72, 1);
}

/** Shows a message in that window until a key is pressed. */
function duty_message(id: u16, ...args: number[]): void {
    crew_duty_window_open();
    text_print_message(id, ...args);
    ui_wait_key_caret();
    ui_window_close();
}

/** The player chooses a ship in the table of the fleet, which is on the screen. Undefined: Esc. */
function choose_ship(): ShipSlotId | undefined {
    cmd_set_fleet_table_hotspots();
    return choose_from_table();
}

// ------------------------------------------------------------ Change Captain
const NO_SHIP_FOR_HERO = 226; // message

/** The first ship of the fleet with this captain. */
function ship_commanded_by(person: PersonId): ShipSlotId | undefined {
    let slot: ShipSlotId = 0;
    while (slot < FLEET_SHIPS && !(is_ship(ship_slot_ptr(slot)) && supply_ptr(slot).captain === person)) {
        slot++;
    }
    return slot < FLEET_SHIPS ? slot : undefined;
}

/**
 * This person commands the ship from now on. If he had another one, the two captains change places. If not, the captain of this ship is an ordinary mate
 * again, unless it's the hero, and the new one gives up his duty.
 * @addr 1E5F:0305
 */
export function cmd_set_ship_captain(slot: ShipSlotId, person: PersonId): void {
    const supply = supply_ptr(slot);
    const before = supply.captain;
    const [old_captain, captain] = [person_ptr(before), person_ptr(person)];
    const may_have_ship = captain.post === Post.commodore || captain.post === Post.captain;
    const other = may_have_ship ? ship_commanded_by(person) : undefined;
    if (other !== undefined) {
        supply_ptr(other).captain = before;
    } else {
        if (old_captain.post !== Post.commodore) {
            old_captain.post = Post.navigator;
        }
        if (captain.post !== Post.commodore) {
            captain.post = Post.captain;
        }
    }
    supply.captain = person;
    if (before !== person) {
        gameEvent?.({ kind: "captainChanged", ship: slot, captain: person });
        if (other !== undefined) {
            gameEvent?.({ kind: "captainChanged", ship: other, captain: before });
        }
    }
}

/** 1 if the hero commands one of the ships. If not, a message reminds the player. @addr 1E5F:03BA */
export function cmd_hero_is_captain(): s16 {
    if (ship_commanded_by(g.hero_id) !== undefined) {
        return 1;
    }
    duty_message(NO_SHIP_FOR_HERO);
    return 0;
}

/** Change Captain: a ship in the table, then its new captain, until Esc. The hero must have a ship in the end. @addr 1E5F:041D */
export function fleet_cmd_change_captain(): void {
    do {
        for (let slot; (slot = choose_ship()) !== undefined; ) {
            const person = choose_from_list(List.mate, person_list_hero_and_crew());
            if (person !== undefined) {
                cmd_set_ship_captain(slot, u8(person));
                fleet_draw_crew_list();
            }
        }
    } while (cmd_hero_is_captain() === 0);
}

// ------------------------------------------------------------ Change Job Duty
const CAPTAIN_HAS_NO_DUTY = 227, APPOINTED = 228, NO_MATES = 229; // messages

/** The rows of the window: first mate, bookkeeper, chief navigator. Their duties are Post.first_mate + row. */
const DUTIES = 3;
const duty_y = (row: number): s16 => s16(24 * row + 112);
const duty_of = (row: u8): u8 => u8(Post.first_mate + row);
/** Who has the duty of a row: g.duty_first_mate, g.duty_bookkeeper, g.duty_navigator. */
const holder_of = (row: number): PersonId => ds.rd8(G.duty_first_mate + row);
const set_holder = (row: number, person: PersonId): void => ds.wr8(G.duty_first_mate + row, person);

/** Finds out who is first mate, bookkeeper and chief navigator. The IDs go to these addresses; ID_NONE: nobody. @addr 1E5F:0183 */
export function fleet_find_officers(first_mate: u16, bookkeeper: u16, navigator: u16): void {
    const places = [first_mate, bookkeeper, navigator];
    places.forEach((at) => ds.wr8(at, ID_NONE));
    for (let i = 0; i < MATES_MOST; i++) {
        const mate = g.mate_roster(i);
        const at = mate === ID_NONE ? undefined : places[person_ptr(mate).post - Post.first_mate];
        if (at !== undefined) {
            ds.wr8(at, mate);
        }
    }
}

/** @addr 1E5F:047D */
export function cmd_open_officer_window(): void {
    ui_window_open(18, 96, 35, 96, 1);
    [G.str_duty_first_mate, G.str_duty_bookkeeper, G.str_duty_navigator].forEach((duty, row) => {
        if (row > 0) {
            text_set_pos(s16(g.text_left), duty_y(row));
        }
        text_puts(duty);
    });
}

/** Writes who has the three duties, and makes the rows the items of the next picker. @addr 1E5F:04C5 */
export function cmd_draw_officer_names(): void {
    const LEFT = 20;
    g.text_left = LEFT;
    g.text_right = 50;
    g.menu_count = DUTIES;
    [G.str_first_mate_pad, G.str_bookkeeper_pad, G.str_navigator_pad].forEach((blank, row) => {
        set_hit_rect(row, 8 * LEFT, duty_y(row), 224, 16);
        text_set_pos(LEFT + 19, duty_y(row));
        const start = text_pen.x;
        const person = holder_of(row);
        if (person !== ID_NONE) {
            text_puts(u16(person_ptr(person).given_name));
        }
        text_fill_to(start + columnX(12), blank);
    });
    set_hit_rect(DUTIES, 144, 96, 280, 96);
}

/** The player chooses a mate for the duty of this row. Who had it before is an ordinary mate again. A captain can't have a duty. @addr 1E5F:060F */
export function cmd_assign_officer(row: u8): void {
    const chosen = choose_from_list(List.mate, fleet_count_mates());
    if (chosen === undefined) {
        return;
    }
    const before = holder_of(row);
    const mate = u8(chosen);
    const person = person_ptr(mate);
    if (person.post === Post.captain) {
        duty_message(CAPTAIN_HAS_NO_DUTY, person.given_name, g.post_names(duty_of(row)));
        return;
    }
    if (person.post >= Post.first_mate && person.post <= Post.chief_navigator) {
        set_holder(person.post - Post.first_mate, ID_NONE);
    }
    if (before < PERSONS.count) {
        person_ptr(before).post = Post.navigator;
    }
    person.post = duty_of(row);
    set_holder(row, mate);
    if (before !== mate) {
        gameEvent?.({ kind: "dutyAssigned", mate, post: person.post });
    }
    duty_message(APPOINTED, person.given_name, g.post_names(person.post));
}

/** Change Job Duty: a duty, then the mate who gets it, until Esc. Without mates (the menu doesn't allow that) its window stays open. @addr 1E5F:0711 */
export function crew_change_job_duty(): void {
    cmd_open_officer_window();
    fleet_find_officers(G.duty_first_mate, G.duty_bookkeeper, G.duty_navigator);
    if (fleet_count_mates() === 0) {
        duty_message(NO_MATES);
        return;
    }
    for (;;) {
        cmd_draw_officer_names();
        const row = ui_grid_picker(u8(g.menu_count), 1, Grid.cancellable);
        if (row === CANCELLED) {
            break;
        }
        cmd_assign_officer(row);
    }
    ui_window_close();
}

// ------------------------------------------------------------ Transfer Crew
// Sailors who have left a ship wait in g.crew_dismiss_count ("Remaining Crew") until the player puts them on another one; g.crew_dismiss_morale is
// their health.
const HOW_MANY_MEN = 230, DISMISS = 231, NO_MEN = 777; // messages

/** Opens the window for the number of sailors who are on no ship. @addr 1E5F:0770 */
export function cmd_open_sailor_window(): void {
    ui_window_open(60, 16, 14, 96, 1);
    text_puts(G.str_remaining_crew_colors);
    text_puts(G.str_remaining_crew);
}

/** Writes that number. @addr 1E5F:07B0 */
export function crew_transfer_print_amount(): void {
    g.text_right = 71;
    g.text_left = 62;
    text_set_pos(62, 72);
    text_puts(G.str_crew_count_colors);
    text_printf(G.fmt_crew_count, g.crew_dismiss_count);
}

/** Two groups of sailors come together: how healthy they are on average. */
const mixed_health = (sailors: u16, health: u8, others: u16, their_health: u8): u8 =>
    u8(uldiv(u32(mul16(sailors, health) + mul16(others, their_health)), u16(sailors + others)));

/**
 * Asks how many sailors should be on a ship: at most as many as it has bunks, and as there are on it and on no ship. The others are on no ship then. Option `pad_present_amount`:
 * the number pad begins with the sailors on the ship.
 * @addr 1E5F:07DD
 */
export function cmd_set_ship_sailors(slot: ShipSlotId): void {
    const [place, supply] = [ship_slot_ptr(slot), supply_ptr(slot)];
    const [on_board, health] = [place.sailors, supply.morale];
    const [free, free_health] = [g.crew_dismiss_count, g.crew_dismiss_morale];
    const most = uint_min(u16(on_board + free), ship_ptr(place.ship).max_sailors);
    if (most === 0) {
        first_mate_says(NO_MEN);
        return;
    }
    cmd_open_bottom_window();
    text_print_message(HOW_MANY_MEN, supply.captain === g.hero_id ? G.str_your : G.str_my, most);
    const answer = starting_with(opt.pad_present_amount ? s32(on_board) : undefined, () => ask_number(0, s32(most)));
    ui_window_close();
    if (answer === undefined) {
        return;
    }
    const sailors = u16(answer);
    const left = u16(free - sailors + on_board);
    place.sailors = sailors;
    g.crew_dismiss_count = left;
    const more = sailors > on_board;
    supply.morale = sailors === 0 ? 0 : more ? mixed_health(on_board, health, u16(sailors - on_board), free_health) : health;
    g.crew_dismiss_morale = left === 0 ? 0 : more ? free_health : mixed_health(free, free_health, u16(on_board - sailors), health);
}

/** If there are still sailors on no ship, asks if they can go. 0: NO. @addr 1E5F:093E */
export function crew_transfer_confirm_dismiss(): s16 {
    const sailors = g.crew_dismiss_count;
    if (sailors === 0) {
        return 1;
    }
    cmd_open_bottom_window();
    text_print_message(DISMISS, sailors, sailors === 1 ? G.str_man : G.str_men);
    const yes = ui_yes_no() !== 0;
    ui_window_close();
    if (yes) {
        gameEvent?.({ kind: "sailorsDismissed", sailors });
    }
    return yes ? 1 : 0;
}

/** Transfer Crew: a ship in the table, then how many sailors it gets, until Esc. @addr 1E5F:0983 */
export function crew_transfer(): void {
    g.crew_dismiss_count = 0;
    g.crew_dismiss_morale = 0;
    cmd_open_sailor_window();
    do {
        for (;;) {
            crew_transfer_print_amount();
            const slot = choose_ship();
            if (slot === undefined) {
                break;
            }
            cmd_set_ship_sailors(slot);
            fleet_draw_crew_list();
        }
    } while (crew_transfer_confirm_dismiss() === 0);
    ui_window_close();
}

// ------------------------------------------------------------ Assign Crew and Rations: rows with a bar between two buttons
const LESS_PICTURE = 0x390, MORE_PICTURE = 0x410; // in g.frame_gfx
const ROW_H = 32;
const row_y = (row: number): s16 => s16(ROW_H * row + 240);
/** Columns from a button for less to the one for more. */
const BUTTON_DISTANCE = 11;

/** Writes the words of the rows, and draws an empty bar for each. `less_x`: the column of the first button, counted from g.text_left. */
function draw_rows(words: readonly u16[], less_x: number): void {
    words.forEach((word, row) => {
        text_set_pos(s16(g.text_left), row_y(row));
        text_puts(word);
        gfx_draw_short_bar_frame(s16(g.text_left + less_x + 2), s16(row_y(row) + 4));
    });
    words.forEach((_, row) => {
        const draw = (x_col: number, picture: u16): void => {
            gfx_put_planar_far(u16(g.text_left + x_col), u16(row_y(row)), 2, 16, 0, picture, mem_get_seg(g.frame_gfx));
        };
        draw(less_x, LESS_PICTURE);
        draw(less_x + BUTTON_DISTANCE, MORE_PICTURE);
    });
}

/** Makes the buttons of `rows` rows the items of the next picker. `w`: how wide they are for the mouse. */
function set_button_rects(rows: number, less_x: number, w: number, window: readonly [x: s16, y: s16, w: number, h: number]): void {
    let item = 0;
    for (let row = 0; row < rows; row++) {
        for (let side = 0; side < 2; side++) {
            set_hit_rect(item++, s16(8 * (g.text_left + less_x + side * BUTTON_DISTANCE)), row_y(row), w, 16);
        }
    }
    set_hit_rect(item, ...window);
    g.menu_count = s16(item);
}

/** Option `click_on_bars`: the bars of the rows, which begin at column `x_col` (see gfx_fill_short_bar), with their values in percent. */
const bars = (x_col: s16, values: readonly (() => number)[]): Bar[] =>
    values.map((value, row) => ({ x_col, y: s16(row_y(row) + 4), less: u8(2 * row), value, most: 100 }));

/** The player presses a button, and the cursor stays on it: even numbers mean less, odd ones more. `rows`: what they stand for, for a screen reader. */
function choose_button(rows: readonly (readonly [word: u16, percent: number])[]): u8 {
    const names = rows.flatMap(([word, percent]) => ["less", "more"].map((button) => `${plainText(word)}: ${percent} %, ${button}`));
    return itemLabels.during({ names }, () => ui_grid_picker(u8(g.menu_count), 2, Grid.cancellable | Grid.keep_cursor));
}

// ------------------------------------------------------------ Assign Crew
const ASSIGN_LESS_X = 11;

/** @addr 1E5F:09CE */
export function crew_panel_open_window(): void {
    ui_open_window(51, 224, 28, 128, 1);
}

/** @addr 1E5F:09E4 */
export function cmd_set_ratio_hotspots(): void {
    set_button_rects(3, ASSIGN_LESS_X, 21, [408, 224, 216, 128]);
}

/** How many percent of the sailors do what isn't said: they fight. */
const combat_percent = ({ helm, lookout }: Supply): number => 100 - lookout - helm;

/**
 * Writes how many sailors of a ship are at the helm, on lookout and for combat, and fills the bars. Option `helm_shown_red`: too few at the helm in red; `lookouts_shown_red`:
 * more than 12 on lookout in red.
 * @addr 1E5F:0A81
 */
export function cmd_draw_ratio_row(slot: ShipSlotId): void {
    const [supply, ship] = [supply_ptr(slot), ship_slot_ptr(slot)];
    const share = (percent: u8): s16 => s16(ldiv(imul16(percent, ship.sailors), 100));
    const { helm, lookout } = fair_split(ship.sailors, supply) ?? { helm: share(supply.helm), lookout: share(supply.lookout) };
    const rows: readonly (readonly [fmt: u16, sailors: number, percent: s16])[] = [
        [G.fmt_crew_helm, helm, supply.helm], [G.fmt_crew_lookout, lookout, supply.lookout],
        [G.fmt_crew_combat, ship.sailors - lookout - helm, s16(combat_percent(supply))],
    ];
    rows.forEach(([fmt, count, percent], row) => {
        text_set_pos(s16(g.text_left + 12), s16(row_y(row) + 16));
        text_printf_red([row === 0 ? helm_in_red(slot) : row === 1 && lookouts_in_red(count)], fmt, count, percent);
        gfx_fill_short_bar(s16(g.text_left + 13), s16(row_y(row) + 4), percent);
    });
}

const ASSIGN_WORDS = (): u16[] => [G.str_crew_navigation, G.str_crew_lookout, G.str_crew_combat];

/** @addr 1E5F:0B8C */
export function crew_panel_draw_duties(): void {
    text_puts(G.str_assign_crew_colors);
    draw_rows(ASSIGN_WORDS(), ASSIGN_LESS_X);
}

/**
 * A button was pressed: one percent less for the first of the three numbers at `percents` (even button), and the second gets it; or one more (odd), taken from
 * the second, or from the third if that has none.
 * @addr 1E5F:0C74
 */
export function crew_panel_arrow(button: u8, percents: u16): void {
    const change = (n: number, by: number): void => ds.wr8(percents + n, u8(ds.rd8(percents + n) + by));
    if (button & 1) {
        if (ds.rd8(percents) < 100) { // not a table size
            change(0, 1);
            change(ds.rd8(percents + 1) === 0 ? 2 : 1, -1);
        }
    } else if (ds.rd8(percents) !== 0) {
        change(0, -1);
        change(1, 1);
    }
}

/** For the buttons of each row: in which order crew_panel_arrow gets the percentages of helm, lookout and combat. */
const CIRCLE = [[0, 1, 2], [1, 2, 0], [2, 0, 1]] as const;

/**
 * The window where the player divides the sailors of a ship, until Esc. Option `hold_less_more`: a button that the mouse holds goes on. Option `click_on_bars`: a click on a bar presses the buttons of
 * its row until it is there.
 * @addr 1E5F:0CA7
 */
export function crew_panel(slot: ShipSlotId): void {
    const supply = supply_ptr(slot);
    crew_panel_open_window();
    cmd_set_ratio_hotspots();
    crew_panel_draw_duties();
    const assign_bars = (): Bar[] => bars(s16(g.text_left + ASSIGN_LESS_X + 2), [() => supply.helm, () => supply.lookout, () => combat_percent(supply)]);
    with_bars(assign_bars, () => with_held_buttons(() => {
        for (;;) {
            cmd_draw_ratio_row(slot);
            const percents = [supply.helm, supply.lookout, u8(combat_percent(supply))] as const;
            const button = choose_button(ASSIGN_WORDS().map((word, row) => [word, percents[row]!]));
            if (button === CANCELLED) {
                return;
            }
            const circle = CIRCLE[button >> 1]!;
            withBuffer(3, (at) => {
                circle.forEach((duty, n) => ds.wr8(at + n, percents[duty]));
                crew_panel_arrow(button, at);
                supply.lookout = ds.rd8(at + circle.indexOf(1));
                supply.helm = ds.rd8(at + circle.indexOf(0));
            });
        }
    }));
    ui_window_close();
}

/** Assign Crew: a ship in the table, then what its sailors do, until Esc. @addr 1E5F:0DB0 */
export function crew_assign(): void {
    for (let slot; (slot = choose_ship()) !== undefined; ) {
        crew_panel(slot);
        fleet_draw_crew_list();
    }
}

// ------------------------------------------------------------ Rations
const RATIONS_LESS_X = 5;

/** @addr 1E5F:2285 */
export function rations_open_window(): void {
    ui_open_window(57, 224, 22, 96, 1);
    g.text_left = 59;
    g.text_right = 75;
    text_puts(G.str_rations_colors);
    draw_rows([G.str_rations_water, G.str_rations_food], RATIONS_LESS_X);
    set_button_rects(2, RATIONS_LESS_X, 16, [456, 224, 176, 96]);
}

/** Writes how much water and food the crew gets, in percent, and fills the bars. @addr 1E5F:23F0 */
export function cmd_draw_percent_value(): void {
    [[G.fmt_rations_water, g.water_ration] as const, [G.fmt_rations_food, g.food_ration] as const].forEach(([fmt, percent], row) => {
        text_set_pos(s16(g.text_left + 11), s16(row_y(row) + 16));
        text_printf(fmt, percent);
        gfx_fill_short_bar(s16(g.text_left + 7), s16(row_y(row) + 4), percent);
    });
}

/**
 * Rations: how much water and food the whole crew gets, until Esc. Nothing without ships. Option `hold_less_more`: a button that the mouse holds goes on. Option `click_on_bars`: a click on a bar
 * presses the buttons of its row until it is there.
 * @addr 1E5F:2455
 */
export function cmd_order_rations(): void {
    if (fleet_count_active_ships() === 0) {
        return;
    }
    text_puts(G.str_rations_colors_2);
    rations_open_window();
    const changed = (percent: u8, by: 1 | -1): u8 => u8(Math.min(Math.max(percent + by, 0), 100)); // not a table size
    with_bars(() => bars(s16(g.text_left + RATIONS_LESS_X + 2), [() => g.water_ration, () => g.food_ration]), () => with_held_buttons(() => {
        for (;;) {
            cmd_draw_percent_value();
            const button = choose_button([[G.str_rations_water, g.water_ration], [G.str_rations_food, g.food_ration]]);
            if (button === CANCELLED) {
                return;
            }
            const by = button & 1 ? 1 : -1;
            if (button < 2) {
                g.water_ration = changed(g.water_ration, by);
            } else {
                g.food_ration = changed(g.food_ration, by);
            }
        }
    }));
    ui_window_close();
}

/** @addr 1E5F:268B */
export function panel_crew_cmd_rations(): void {
    cmd_order_rations();
}

// ------------------------------------------------------------ Wages
const Wages = { content: 220, how_much_for_me: 221, how_much_for: 222, thanks: 223 } as const; // messages
const CONTENT = 80; // person_t.loyalty
const HIGHEST_WAGES = 2000;

/** Which of the mates this is: g.mate_roster and g.mate_wages go by it. 0 for somebody else. */
function place_in_roster(person: PersonId): u8 {
    for (let i = 0; i < MATES_MOST; i++) {
        if (g.mate_roster(i) === person) {
            return i;
        }
    }
    return 0;
}

/**
 * A mate gets higher wages, which makes him more loyal, or says that he is content. They can't become lower: the number pad doesn't take less than now, so
 * his answer to that (message 224) never comes. g.mate_wages counts tens of gold, so the last digit is lost; yet every 5 gold count for his loyalty, also
 * those that he doesn't get. Option `wages_in_tens` corrects that. Option `pad_present_amount`: the number pad begins with his present wages, so Enter leaves them.
 * @addr 1E5F:24D9
 */
export function crew_wages_list(person: PersonId): void {
    const place = place_in_roster(person);
    const mate = person_ptr(person);
    if (mate.loyalty >= CONTENT) {
        ui_person_say(person);
        text_print_message(Wages.content);
        ui_wait_key_caret();
        ui_window_close();
        return;
    }
    const before = u16(10 * g.mate_wages(place));
    const speaker = crew_say_bookkeeper_first();
    if (speaker === person) {
        text_print_message(Wages.how_much_for_me, before);
    } else {
        text_print_message(Wages.how_much_for, mate.given_name, before);
    }
    const answer = starting_with(opt.pad_present_amount ? s32(before) : undefined, () => ask_number(s32(before), HIGHEST_WAGES));
    if (answer === undefined) {
        ui_window_close();
        return;
    }
    if (speaker === person) {
        ui_clear_window_text();
    } else {
        ui_window_close();
        ui_person_say(person);
    }
    text_print_message(Wages.thanks);
    ui_wait_key_caret();
    ui_window_close();

    const tens = u8(udiv16(u16(answer), 10));
    const raise = u16((opt.wages_in_tens ? 10 * tens : answer) - before);
    mate.loyalty = u8(uint_min(100, u16(udiv16(raise, 5) + mate.loyalty)));
    g.set_mate_wages(place, tens);
    if (10 * tens > before) {
        gameEvent?.({ kind: "wagesRaised", mate: person, wages: u16(10 * tens) });
    }
}

/** Wages: a mate, then what he gets a month, until Esc. @addr 1E5F:2690 */
export function crew_wages(): void {
    for (let mates; (mates = fleet_count_mates()) !== 0; ) {
        const mate = choose_from_list(List.mate, mates);
        if (mate === undefined) {
            break;
        }
        crew_wages_list(u8(mate));
    }
}

// ------------------------------------------------------------ the menu
const CREW_MENU = 27; // in MENU.DAT
const Item = { change_captain: 0, change_duty: 1, transfer_crew: 2, assign_crew: 3, wages: 4, rations: 5 } as const;
const ITEMS = 6;
/** What is grey without ships and without mates, as bits. */
const NEED_SHIPS: u16 = (1 << Item.change_captain) | (1 << Item.transfer_crew) | (1 << Item.assign_crew) | (1 << Item.rations);
const NEED_MATES: u16 = (1 << Item.change_duty) | (1 << Item.wages);

/**
 * The button Crew (F2). It comes back after each item, until Esc. Without ships or mates some items are grey. The table of the ships stays on the screen
 * until the menu is over; see with_crew_list.
 * @addr 1E5F:2890
 */
export function panel_crew_tab(): void {
    withBuffer(2 * ITEMS + 0x100, (items) => {
        menu_load(CREW_MENU, items, u16(items + 2 * ITEMS));
        for (let more = true; more; ) {
            if (fleet_count_active_ships() === 0) {
                g.menu_disabled_mask |= NEED_SHIPS;
            }
            if (fleet_count_mates() === 0) {
                g.menu_disabled_mask |= NEED_MATES;
            }
            switch (ui_menu_place_at_tabs(136, ITEMS, items)) {
                case Item.change_captain:
                    with_crew_list(fleet_cmd_change_captain);
                    break;
                case Item.change_duty:
                    with_crew_list(crew_change_job_duty);
                    break;
                case Item.transfer_crew:
                    with_crew_list(crew_transfer);
                    break;
                case Item.assign_crew:
                    with_crew_list(crew_assign);
                    break;
                case Item.wages:
                    crew_wages();
                    break;
                case Item.rations:
                    panel_crew_cmd_rations();
                    break;
                default:
                    more = false;
            }
        }
    });
    cmd_redraw_map_fadein();
}
