// The levels of a person in navigation and battle (JohanLi's levels.md).
import { G, g } from "../../gen/globals.ts";
import { ID_NONE } from "../../gen/limits.ts";
import type { Person } from "../../gen/types.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { rand_n, uint_min } from "../../kl/math.ts";
import { snd_sfx_note, snd_sfx_set_voice, snd_sfx_silence } from "../../kl/snd/effects.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { timer_wait } from "../../kl/timer/timer.ts";
import { ds } from "../../machine/mem.ts";
import { imul16, s16, type s32, u16, u8 } from "../../x86/int.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ui_window_close } from "../ui/window.ts";
import { crew_say_first_mate_first } from "./crew.ts";
import { person_ptr } from "./tables.ts";

const HIGHEST = 18;

/** So much experience is needed for the level after this one: 30 * level², and from level 18 on always the same. @addr 0FC4:BBBC */
export function level_exp_threshold(level: u8): s32 {
    const counted = uint_min(level, HIGHEST);
    return imul16(u16(counted * counted), 30);
}

const LAST_LEVEL = 100;
const ABILITIES = 0x14; // person_t: leadership, seamanship, knowledge, intuition, ...
const MOST = 100;

/** One of a person's abilities grows by 0, 1 or 2 points, but not beyond 100. `n`: 0 leadership, 1 seamanship, 2 knowledge, 3 intuition. Returns by how many. */
function grow(person: Person, n: number): u8 {
    const at = person.p + ABILITIES + n;
    const points = rand_n(3);
    const by = u8(uint_min(u16(MOST - ds.rd8(at)), points));
    ds.wr8(at, u8(ds.rd8(at) + by));
    return by;
}

/**
 * More experience for a person in navigation or battle. Returns how many levels higher he is now; if it's any, leadership, seamanship, knowledge and intuition grow a
 * little. `level`, `exp`: addresses of the two fields. At level 100 the experience begins at 0 again.
 * @addr 0FC4:BBD4
 */
export function level_add_exp(level: u16, exp: u16, person: Person, amount: s16): s16 {
    ds.wr16(exp, u16(ds.rd16(exp) + amount));
    let gained: s16 = 0;
    for (;;) {
        const needed = s16(level_exp_threshold(ds.rd8(level)));
        if (needed > ds.rds16(exp)) {
            break;
        }
        if (ds.rd8(level) === LAST_LEVEL) {
            ds.wr16(exp, 0);
            break;
        }
        gained++;
        ds.wr16(exp, u16(ds.rd16(exp) - needed));
        ds.wr8(level, u8(ds.rd8(level) + 1));
    }
    if (gained !== 0) {
        for (let n = 0; n < 4; n++) {
            grow(person, n);
        }
    }
    return gained;
}

/**
 * Somebody has a higher navigation level: "Commodore's navigation level and Seamanship increased." The first mate says it, with a sound. Leadership, seamanship and
 * knowledge grow a little once more, and only this time he tells. `is_mate`: 0 for the hero.
 * @addr 0FC4:BC4C
 */
export function level_navigation_up(is_mate: s16, person: Person): void {
    const { text_left, text_right } = g;
    mouse_hide();
    const speaker = crew_say_first_mate_first();
    if (speaker !== ID_NONE && person_ptr(speaker).p === person.p) {
        text_printf(G.str_level_my);
    } else if (is_mate === 0) {
        text_printf(G.str_level_commodores);
    } else {
        text_printf(G.fmt_level_name, person.given_name);
        text_printf(G.str_level_s);
    }
    text_printf(G.str_navigation_level);
    for (let n = 0; n < 3; n++) {
        if (grow(person, n) !== 0) {
            text_printf(G.str_level_and);
            text_printf(G.fmt_level_ability, g.ability_names(n));
        }
    }
    text_printf(G.str_level_increased);
    snd_sfx_set_voice(g.fmvoice_level_up);
    snd_sfx_note(60);
    timer_wait(20);
    snd_sfx_silence();
    ui_wait_key_caret();
    ui_window_close();
    mouse_show();
    g.text_left = text_left;
    g.text_right = text_right;
}
