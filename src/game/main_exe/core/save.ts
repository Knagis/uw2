// The save file KOUKAI2.DAT (core.md section 3).
import { G, g } from "../../gen/globals.ts";
import { ID_NONE, LOG_SIZE, SAVE_HEADER_SIZE, SAVE_SLOT_SIZE, SAVE_SLOTS, STATE_BASE, STATE_SIZE } from "../../gen/limits.ts";
import { SaveSlotHeader } from "../../gen/types.ts";
import {
    file_close, file_create, file_open, file_read, file_read_far, file_seek, file_write, file_write_far, NO_FILE,
} from "../../kl/fileio/file.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { snd_sfx_silence } from "../../kl/snd/effects.ts";
import { snd_music_fade_out, snd_music_is_playing } from "../../kl/snd/music.ts";
import { mem_fill, str_append } from "../../kl/str.ts";
import { text_puts, text_set_pos } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { timer_wait_tenths } from "../../kl/timer/timer.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { ds } from "../../machine/mem.ts";
import { itemLabels } from "../../machine/menu_trace.ts";
import { withBuffer } from "../../machine/stack.ts";
import { onStateImage } from "../../machine/state_image.ts";
import { plainText } from "../../machine/text_trace.ts";
import { AUTO_SLOTS, Mark } from "../../shared/save_file.ts";
import { imul16, s16, s32, u16, u8, udiv16, urem16 } from "../../x86/int.ts";
import { opt } from "../options.ts";
import { storm_howls, Weather, weather_now } from "../sea/sea_state.ts";
import { set_hit_rect, ui_stamp_disabled_item, ui_yes_no, WHITE } from "../ui/menu.ts";
import { slot_memory } from "../ui/menu_memory.ts";
import { CANCELLED, Grid, ui_grid_picker } from "../ui/picker.ts";
import { ui_open_window, ui_window_close } from "../ui/window.ts";
import { auto_save_loaded } from "./auto_save.ts";
import { game_set_hero_record_ptrs } from "./hero.ts";
import { game_reenter_location } from "./main.ts";
import { menu_load, text_print_message } from "./messages.ts";
import { game_init_runtime_state } from "./newgame.ts";
import { load_extras, save_extras } from "./save_extras.ts";
import { person_ptr, port_ptr } from "./tables.ts";
import { game_title_menu, TITLE_MENU } from "./title.ts";

/**
 * Makes a save file without saved games if there is none (and `create` isn't 0), then shows the title menu. An existing file isn't
 * checked. If the disk can't be written, that's a disk error. @addr 0FC4:6FA2
 */
export function save_ensure_file(create: u16): void {
    if (create !== 0) {
        let fd = file_open(G.str_koukai2_dat, 0);
        if (fd === NO_FILE) {
            fd = file_create(G.str_koukai2_dat);
            file_write(fd, G.hero_id, 1);
            withBuffer(SaveSlotHeader.size, (empty) => {
                mem_fill(SaveSlotHeader.size, 0, empty);
                for (let slot = 0; slot < SAVE_SLOTS; slot++) {
                    file_write(fd, empty, SaveSlotHeader.size);
                }
            });
            for (let slot = 0; slot < SAVE_SLOTS; slot++) {
                // the voyage log isn't there but in a block of its own: what is written in its place are variables behind the tables
                file_write(fd, STATE_BASE, u16(SAVE_SLOT_SIZE));
            }
        }
        file_close(fd);
    }
    game_title_menu();
}

/** The 15 bytes of all slots, in a buffer. They follow the first byte of the file. */
export const HEADERS_SIZE = SAVE_SLOTS * SaveSlotHeader.size;
export function read_headers(fd: u16, headers: SaveSlotHeader): void {
    file_seek(fd, 1, 0);
    file_read(fd, u16(headers.p), HEADERS_SIZE);
}
export function write_headers(fd: u16, headers: SaveSlotHeader): void {
    file_seek(fd, 1, 0);
    file_write(fd, u16(headers.p), HEADERS_SIZE);
}

const LEFT = 168, WIDTH = 304, ROW = 16, FIRST_COLUMN = 21, COLUMNS = 38; // columns of 8 pixels
const slot_row = (slot: u8): s16 => s16(ROW * slot + 96);

/** Where the ten slots are on the screen, and the window around them. @addr 0FC4:68C8 */
export function save_set_slot_hotspots(): void {
    for (let slot = 0; slot < SAVE_SLOTS; slot++) {
        set_hit_rect(slot, LEFT, slot_row(slot), WIDTH, ROW);
    }
    set_hit_rect(SAVE_SLOTS, LEFT, 48, WIDTH, 288);
}

/** Where a game was saved: the name of the port, or "at sea". */
const place_of = (slot: SaveSlotHeader): u16 => (slot.port === ID_NONE ? G.str_at_sea : u16(port_ptr(slot.port).name));

/**
 * Opens the window with the list of saved games. `title`: which item of the title menu is its title. Reads the headers of all slots from the
 * file to `headers`. @addr 0FC4:6913
 */
export function save_show_slot_list(fd: u16, title: u16, headers: SaveSlotHeader): void {
    withBuffer(8 + 256, (items) => {
        menu_load(TITLE_MENU, items, u16(items + 8));
        read_headers(fd, headers);
        ui_open_window(19, 48, 42, 288, 1);
        text_set_pos(35, 64);
        text_puts(ds.rd16(items + u16(2 * title)));
    });
    for (let i = 0; i < SAVE_SLOTS; i++) {
        const slot = headers.at(i);
        text_set_pos(FIRST_COLUMN, slot_row(i));
        if (ds.rd8(slot.date) === 0) {
            text_printf(G.fmt_empty_slot, i + 1);
        } else {
            text_puts(u16(slot.date));
            text_printf(G.fmt_slot_hero, person_ptr(slot.hero_id).given_name);
            text_puts(place_of(slot));
        }
    }
    text_set_pos(28, 272);
    text_print_message(951);
}

/** What a slot is called for a screen reader. */
function slot_label(slot: SaveSlotHeader, number: number): string {
    const date = plainText(u16(slot.date));
    if (date === "") {
        return `${number}, empty`;
    }
    return `${number}: ${date}, ${plainText(u16(person_ptr(slot.hero_id).given_name))}, ${plainText(place_of(slot))}${slot.mark & Mark.automatic ? ", automatic" : ""}`;
}

/**
 * Which slot? Undefined: none. Those in `greyed`, as in g.menu_disabled_mask, can't be chosen. Option `menus_remember`: the cursor begins at the slot that was chosen last in Save or Load (slot_memory),
 * or the next one after it that isn't grey, or the first.
 */
function pick_slot(headers: SaveSlotHeader, greyed: u16 = 0): u8 | undefined {
    save_set_slot_hotspots();
    g.menu_disabled_mask |= greyed;
    const names: string[] = [];
    for (let i = 0; i < SAVE_SLOTS; i++) {
        names.push(slot_label(headers.at(i), i + 1));
    }
    const remembers = opt.menus_remember;
    if (remembers) {
        let cursor = slot_memory.slot ?? 0;
        while (cursor < SAVE_SLOTS && (g.menu_disabled_mask & (1 << cursor)) !== 0) {
            cursor++;
        }
        g.menu_cursor = s16(cursor < SAVE_SLOTS ? cursor : 0);
    }
    const slot = itemLabels.during({ names }, () => ui_grid_picker(SAVE_SLOTS, 1, Grid.cancellable | (remembers ? Grid.keep_cursor : 0)));
    if (remembers && slot !== CANCELLED) {
        slot_memory.slot = slot;
    }
    return slot === CANCELLED ? undefined : slot;
}

const DUKE_PENDING = 0x02, MUSIC_ON = 0x04, STORY = 0x40; // g.options
const NO_STORY = 0xFF;

/** Where a slot begins in the file. */
const slot_position = (slot: u8): s32 => s32(imul16(slot, SAVE_SLOT_SIZE) + SAVE_HEADER_SIZE);

/** Reads a slot into the state tables and the log. */
function read_slot(fd: u16, slot: u8): void {
    file_seek(fd, slot_position(slot), 0);
    file_read(fd, STATE_BASE, u16(STATE_SIZE));
    file_read_far(fd, mem_get_seg(g.log_buffer_handle), 0, LOG_SIZE);
    onStateImage("save");
}

/** Which stories go on. After the end as a duke the hero's own is over, and the shared one begins again. */
function choose_story(): void {
    if ((g.options & (STORY | DUKE_PENDING)) === 0) {
        g.snr_hero.section = NO_STORY;
        g.snr_hero.subsection = 0;
    } else if ((g.options & DUKE_PENDING) === 0) {
        g.options |= STORY;
        g.snr_shared.section = 0;
        g.snr_shared.subsection = 0;
    } else {
        g.options |= STORY | DUKE_PENDING;
    }
}

/**
 * The player chooses a saved game, and it is loaded. Returns 0 if he changed his mind. Where the game goes on is up to the caller.
 * @addr 0FC4:6A21
 */
export function save_load_game(fd: u16): s16 {
    return withBuffer(HEADERS_SIZE, (buffer) => {
        mem_fill(HEADERS_SIZE, 0, buffer);
        const headers = new SaveSlotHeader(buffer);
        save_show_slot_list(fd, 0, headers);
        let slot: u8 | undefined;
        for (;;) {
            slot = pick_slot(headers);
            if (slot === undefined) {
                ui_window_close();
                return 0;
            }
            if (ds.rd8(headers.at(slot).date) === 0) {
                ui_open_window(25, 256, 30, 48, 1);
                text_set_pos(27, 272);
                text_print_message(953); // there is no game
                timer_wait_tenths(10);
            } else {
                ui_open_window(24, 256, 32, 48, 1);
                text_set_pos(26, 272);
                text_print_message(952);
                if (ui_yes_no()) {
                    read_slot(fd, slot);
                    choose_story();
                    auto_save_loaded(slot, headers);
                    gameEvent?.({ kind: "gameLoaded", slot });
                    break;
                }
            }
            ui_window_close();
        }
        game_set_hero_record_ptrs();
        game_init_runtime_state();
        load_extras(fd, slot);
        ui_window_close();
        snd_sfx_silence();
        if (weather_now() === Weather.storm) {
            storm_howls();
        }
        if ((g.options & MUSIC_ON) === 0) {
            snd_music_fade_out(20);
            while (snd_music_is_playing()) {
                // the device lets time pass inside the call
            }
        }
        ds.wr8(G.str_koukai2_dat, g.drive_letter);
        ui_window_close();
        return 1;
    });
}

const DIGIT_0 = 0x30, SPACE = 0x20, SLASH = 0x2F;

/** Fills in what the list of saved games says about the running game: date ("May/17/1522", "May/ 3/1522"), port and hero. */
function write_header(header: SaveSlotHeader): void {
    mem_fill(SaveSlotHeader.size, 0, u16(header.p));
    const put = (at: number, char: u8): void => ds.wr8(header.date + at, char);
    const [year, day] = [u16(g.date.year + 1), u16(g.date.day + 1)]; // without the century
    str_append(u16(header.date), g.month_abbrev_ptrs(g.date.month));
    put(3, SLASH);
    put(4, day < 10 ? SPACE : u8(udiv16(day, 10) + DIGIT_0));
    put(5, u8(urem16(day, 10) + DIGIT_0));
    str_append(u16(header.date), G.str_save_century);
    put(9, u8(udiv16(year, 10) + DIGIT_0));
    put(10, u8(urem16(year, 10) + DIGIT_0));
    header.port = g.cur_port;
    header.hero_id = g.hero_id;
}

/**
 * Writes the running game to a slot. The game goes on from this moment when it's loaded, so g.resume_date becomes the date of now. `headers`: those of all slots, as they are in the file; `mark`
 * can change them before they are written. What options have to keep follows behind all slots (save_extras.ts).
 */
export function write_slot(fd: u16, slot: u8, headers: SaveSlotHeader, mark?: () => void): void {
    write_header(headers.at(slot));
    mark?.();
    write_headers(fd, headers);
    const { year, month, day, tick } = g.date;
    Object.assign(g.resume_date, { year, month, day, tick });
    file_seek(fd, slot_position(slot), 0);
    file_write(fd, STATE_BASE, u16(STATE_SIZE));
    file_write_far(fd, mem_get_seg(g.log_buffer_handle), 0, LOG_SIZE);
    save_extras(fd, slot);
    gameEvent?.({ kind: "gameSaved", slot, ...(headers.at(slot).mark & Mark.automatic && { automatic: true }) });
}

/** Option `auto_save`: the list shows the slots of the automatic saves in grey. Returns their bits for g.menu_disabled_mask. */
function grey_auto_slots(): u16 {
    let greyed: u16 = 0;
    for (const slot of opt.auto_save ? AUTO_SLOTS : []) {
        ui_stamp_disabled_item(FIRST_COLUMN, u16(slot_row(slot)), COLUMNS, WHITE);
        greyed |= 1 << slot;
    }
    return greyed;
}

/** The player chooses a slot, and the running game is written there. Returns 0 if he changed his mind. Option `auto_save`: not 9 and 10. @addr 0FC4:6BD2 */
export function save_save_game(fd: u16): s16 {
    return withBuffer(HEADERS_SIZE, (buffer) => {
        mem_fill(HEADERS_SIZE, 0, buffer);
        const headers = new SaveSlotHeader(buffer);
        save_show_slot_list(fd, SAVE_TITLE, headers);
        const greyed = grey_auto_slots();
        for (;;) {
            const slot = pick_slot(headers, greyed);
            if (slot === undefined) {
                ui_window_close();
                return 0;
            }
            ui_open_window(24, 256, 32, 48, 1);
            text_set_pos(26, 272);
            text_print_message(954);
            if (ui_yes_no()) {
                write_slot(fd, slot, headers);
                ui_window_close();
                ui_window_close();
                return 1;
            }
            ui_window_close();
        }
    });
}
/** "Save Game": the fourth item of the title menu's texts, which the menu itself doesn't show. */
const SAVE_TITLE = 3;

/** What save_load_menu is for. 2 and 3 are for the ends of the game (game_ending). */
export const SaveMenu = { save: 0, load: 1 } as const;
const READ_ONLY = 0; // for file_open
export const READ_AND_WRITE = 2;

/**
 * Shows the list of saved games to save or to load one. `mode`: SaveMenu. Returns 1 if a game was loaded; then the hero is there already, and the caller
 * has to end what was going on. Nothing happens without the file. @addr 0FC4:6DA8
 */
export function save_load_menu(mode: u8): s16 {
    const fd = file_open(G.str_koukai2_dat, mode === SaveMenu.load ? READ_ONLY : READ_AND_WRITE);
    if (fd === NO_FILE) {
        return 0;
    }
    let loaded: s16 = 0;
    if (mode === SaveMenu.load) {
        loaded = save_load_game(fd);
    } else {
        save_save_game(fd);
    }
    file_close(fd);
    util_nop_save_menu();
    if (loaded) {
        game_reenter_location();
    }
    return loaded;
}

/** Called when the menu for saving and loading is done with KOUKAI2.DAT. @addr 0FC4:6138 */
export function util_nop_save_menu(): void {
    // empty in the original
}
