// The title menu: load a game, start a new one, quit (core.md section 1).
import { G, g } from "../../gen/globals.ts";
import { file_close, file_open, NO_FILE } from "../../kl/fileio/file.ts";
import { text_puts, text_set_pos } from "../../kl/text/console.ts";
import { call_far } from "../../machine/far_call.ts";
import { host } from "../../machine/host.ts";
import { ds } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { type s16, u16 } from "../../x86/int.ts";
import { ui_yes_no, menu_in_window } from "../ui/menu.ts";
import { ui_open_window, ui_window_close } from "../ui/window.ts";
import { Ending, game_ending } from "./ending.ts";
import { newgame_select_hero } from "./hero.ts";
import { menu_load, text_print_message } from "./messages.ts";
import { newgame_init } from "./newgame.ts";
import { save_load_game } from "./save.ts";

export const TITLE_MENU = 56; // in MENU.DAT; its fourth item, Save Game, isn't shown
const ITEMS = 3;
const QUIT = 2;

/** Load Game. Returns 0 if there is no save file, or the player changed his mind. @addr 0FC4:6E2E */
export function title_cmd_load(): s16 {
    const fd = file_open(G.str_koukai2_dat, 0);
    if (fd === NO_FILE) {
        return 0;
    }
    const loaded = save_load_game(fd);
    file_close(fd);
    return loaded;
}

/**
 * New Game. Returns 0 if the player changed his mind with Esc. The original can also start without the menu and the choice of a hero, for
 * its programmers, with the name from a file; nothing ever switches that on. @addr 0FC4:6E5C
 */
export function title_cmd_new(): s16 {
    if (newgame_select_hero(0) === -1) {
        return 0;
    }
    newgame_init();
    host.setSaveDue(true); // option `auto_save`
    return 1;
}

/** Quit Game. `items`: the addresses of the menu's texts. Comes back only if the answer is no. @addr 0FC4:6ECA */
export function title_cmd_quit(items: u16): s16 {
    ui_open_window(22, 0x30, 36, 0x50, 1);
    text_set_pos(35, 0x40);
    text_puts(ds.rd16(items + 2 * QUIT));
    text_set_pos(24, 0x60);
    text_print_message(958);
    const yes = ui_yes_no();
    ui_window_close();
    if (yes) {
        game_ending(Ending.quit);
    }
    return 0;
}

/** Shows the menu until a game has begun: the functions behind the items return 1 then. @addr 0FC4:6F30 */
export function game_title_menu(): void {
    withBuffer(8 + 256, (items) => {
        menu_load(TITLE_MENU, items, u16(items + 8));
        let started: s16;
        do {
            ui_open_window(33, 0x30, 13, 0x70, 0);
            const item = menu_in_window(33, 0x30, ITEMS, 32, items, 0);
            ui_window_close();
            started = call_far<s16>(g.title_menu_handlers(item), items);
        } while (!started);
    });
}
