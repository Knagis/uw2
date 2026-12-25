// The Pub (port.md section 5): its menu, a round for everybody, and the way to the games. Sailors are in pub_crew.ts, what the guests tell in pub_rumors.ts,
// the guests themselves in pub_guests.ts, the waitress in waitress.ts.
import { G, g } from "../../gen/globals.ts";
import { file_close } from "../../kl/fileio/file.ts";
import { ls11_decode_near, ls11_read_dict } from "../../kl/ls11/ls11.ts";
import { uint_min } from "../../kl/math.ts";
import { pal_fade_to_black, pal_fade_to_target } from "../../kl/pal/fade.ts";
import { call_handler } from "../../machine/far_call.ts";
import { ds } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { idiv16, imul16, s16, s32, u16, u8, udiv16 } from "../../x86/int.ts";
import { lrem } from "../../x86/longmath.ts";
import { bookkeeper_says } from "../core/crew.ts";
import { pal_select_time_of_day } from "../core/daylight.ts";
import { file_open_or_exit } from "../core/files.ts";
import { text_print_message } from "../core/messages.ts";
import { waitress_ptr } from "../core/tables.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ui_menu } from "../ui/menu.ts";
import { ask_number } from "../ui/number_pad.ts";
import { CANCELLED } from "../ui/picker.ts";
import { pic_draw_graph_record } from "../ui/pictures.ts";
import { dialog_vendor_say, ui_named_panel_open, ui_talk_message, ui_talk_random_face } from "../ui/talk.ts";
import { ui_draw_frame, ui_window_close } from "../ui/window.ts";
import { building_command, building_draw_screen, building_restore_screen, is_greeted, with_menu } from "./building.ts";
import { gold_spend } from "./gold.ts";
import { RECRUITED } from "./pub_crew.ts";
import { tavern_treat_rumor } from "./pub_rumors.ts";
import { fleet_count_active_ships } from "./ships.ts";
import { Building } from "./town.ts";
import { FIRST_FACE, tavern_pick_waitress, waitress_find_port_girl, waitress_greet } from "./waitress.ts";

const MENU = 15; // in MENU.DAT
const RECRUIT = 1, DISMISS = 2, WAITRESS = 16; // bits of g.menu_disabled_mask

// ------------------------------------------------------------ Treat
const MOST_BOTTLES = 50;
const GOLD_IN_HAND = 10_000; // he pays with coins, not with ingots, but changes one

/**
 * Treat: a round of the port's specialty for everybody. The mood gets better, the more so the more Charm the hero has and the poorer the port is; that
 * decides how many sailors can be recruited. Then a guest tells him something.
 * @addr 1E5F:809D
 */
export function tavern_cmd_treat(): void {
    const { liquor, commerce } = g.cur_port_economy;
    const price = g.liquor_prices(liquor);
    dialog_vendor_say(19, g.liquor_names(liquor), price, price === 1 ? G.str_piece : G.str_pieces);
    const gold = s16(lrem(s32(g.gold), GOLD_IN_HAND) + (s32(g.gold) >= GOLD_IN_HAND ? GOLD_IN_HAND : 0));
    const most = uint_min(MOST_BOTTLES, u16(idiv16(gold, price)));
    if (most === 0) {
        bookkeeper_says(28);
    } else {
        const bottles = ask_number(0, s32(most)) ?? 0;
        if (bottles !== 0) {
            const strength = udiv16(u16(200 * bottles), commerce);
            g.pub_enthusiasm = u8(uint_min(100, u16(idiv16(s16(imul16(strength, g.hero.charm)), 10) + g.pub_enthusiasm)));
            gold_spend(s16(price * bottles));
            tavern_treat_rumor(strength);
            return;
        }
    }
    ui_draw_frame(30, 8, 30, 128, 0); // the landlord has nothing more to say
}

// ------------------------------------------------------------ Gamble
const CARDS_AND_DICE = 9, PICTURES_SIZE = 0x15C0; // in DATA1.LZW
const DICTIONARY_SIZE = 0x100;
const TABLE = 27, SCREEN = 3; // pictures in GRAPH.DAT

/**
 * Gamble: Black Jack or Dice, until the player presses Esc. The whole screen changes, and at the end the Pub is drawn again.
 * @addr 1E5F:9659
 */
export function tavern_cmd_gamble(): void {
    if (g.gold === 0) {
        ui_talk_random_face();
        text_print_message(1010);
        ui_wait_key_caret();
        ui_window_close();
        return;
    }
    // a slip of the dice game changes one of these pictures: see gamble_dice_hold
    withBuffer(PICTURES_SIZE + DICTIONARY_SIZE + 4, (pictures) => {
        const dictionary = u16(pictures + PICTURES_SIZE);
        const games = u16(dictionary + DICTIONARY_SIZE);
        ds.wr16(games, G.str_black_jack);
        ds.wr16(games + 2, G.str_dice);
        const fd = file_open_or_exit(G.str_data1_lzw);
        ls11_decode_near(fd, pictures, PICTURES_SIZE, CARDS_AND_DICE, ls11_read_dict(fd, dictionary));
        file_close(fd);
        g.gamble_gfx = pictures;
        let game: u8;
        do {
            pal_fade_to_black();
            pic_draw_graph_record(0, 0, TABLE);
            pal_fade_to_target();
            game = ui_menu(60, 104, 2, games, 1);
            if (game !== CANCELLED) {
                call_handler(g.gamble_cmds(game));
            }
        } while (game !== CANCELLED);
        pal_fade_to_black();
        pic_draw_graph_record(0, 0, SCREEN);
        building_draw_screen(Building.pub);
        pal_fade_to_target();
    });
}

// ------------------------------------------------------------ the Pub
/** The landlord greets the hero. In Lisbon it's the landlady, who knows his name. */
function greet(): void {
    const specialty = g.liquor_names(g.cur_port_economy.liquor);
    if (g.pub_port_girl.p === 0) {
        dialog_vendor_say(18, specialty);
    } else {
        ui_named_panel_open(FIRST_FACE, u16(waitress_ptr(0).name));
        ui_talk_message(17, g.hero.given_name, specialty);
        ui_wait_key_caret();
        ui_window_close();
    }
    if (g.pub_attendant.p !== 0) {
        waitress_greet();
    }
}

/** The Pub, from the greeting until the player presses Esc in its menu. @addr 1E5F:9820 */
export function tavern_main(): void {
    g.pub_enthusiasm = u8(udiv16(g.hero.charm, 3));
    g.pub_port_girl = waitress_find_port_girl();
    g.pub_attendant = tavern_pick_waitress();
    if (is_greeted()) {
        greet();
    }
    with_menu(MENU, (items) => {
        let item: u8;
        do {
            if ((g.day_flags & RECRUITED) !== 0) {
                g.menu_disabled_mask |= RECRUIT;
            }
            if (g.pub_attendant.p === 0) {
                g.menu_disabled_mask |= WAITRESS;
            }
            if (fleet_count_active_ships() === 0) {
                g.menu_disabled_mask |= RECRUIT | DISMISS;
            }
            item = building_command(6, items, (i) => g.pub_cmds(i));
            building_restore_screen();
        } while (item !== CANCELLED);
    });
    pal_select_time_of_day();
    pal_fade_to_target();
}
