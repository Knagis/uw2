// The machine that runs the story scripts (core.md section 5). An operation is one byte and up to five more for its operands. The two highest bits say what kind it
// is: a value goes somewhere, something is calculated, two values are compared, or something happens in the game.
import { G, g } from "../../gen/globals.ts";
import { ID_NONE, PERSONS } from "../../gen/limits.ts";
import { pal_fade_to_black } from "../../kl/pal/fade.ts";
import { str_copy } from "../../kl/str.ts";
import { text_puts, text_set_pos } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { call_far } from "../../machine/far_call.ts";
import { DosFatal } from "../../machine/exit.ts";
import { host } from "../../machine/host.ts";
import { ds } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { idiv16, imul16, mul16, s16, shl16, shr16, u16, u8, udiv16, urem16 } from "../../x86/int.ts";
import { game_ending } from "../core/ending.ts";
import { is_unmentioned, mentioned_from } from "../core/hidden_ports.ts";
import { refusal_ends_at } from "../core/job_journal.ts";
import { opt } from "../options.ts";
import { drawn_mission } from "../port/adventure_missions.ts";
import { takes_adventure_fame } from "../port/halved_fame.ts";
import { is_gone } from "../port/job_people.ts";
import { FIRST_MISSION, Job, Var } from "../port/job.ts";
import { is_left_in_peace, overlooks_refusal_in_story } from "../port/royal_missions.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import {
    snr_add_mate, snr_commission_ship, snr_create_pending_ship, snr_fleet_recompute_course, snr_free_cargo, snr_gold_add, snr_gold_ingots, snr_gold_set, snr_gold_sub,
    snr_load_goods, snr_op_barmaid_love, snr_op_duel, snr_random, snr_record_field_ptr, snr_rng_restore, snr_rng_save, snr_store_yes_no_flag, snr_unload_goods,
} from "./effects.ts";
import { goes_to, takes_savings } from "./gifts.ts";
import {
    snr_cmd_event_picture, snr_op_menu, snr_panel_close_top, snr_panel_draw_portrait, snr_panel_open, snr_panel_select, snr_panels_close_all, snr_play_music,
    snr_print_message_paged,
} from "./panels.ts";
import {
    Operand, set_story_flag, set_story_var, snr_fetch_word, snr_load_section, snr_read_byte, snr_resolve_dst, snr_resolve_src, snr_sync_stream, story_flag, story_var,
} from "./script.ts";
import { snr_build_menu_lines, snr_load_mes_expanded } from "./texts.ts";

/** What the functions for the four kinds of operations return. */
const GO_ON = 1, STOP = 0;

const BOTTOM_LINE = 0x170;

/**
 * Something is wrong in a script: shows where, and the operation in binary, until the player presses a key. That helped those who wrote the scripts; no script
 * of the English version gets here.
 * @addr 2DFF:4102
 */
export function snr_error(operation: u16, y: s16): void {
    text_set_pos(0, y);
    text_puts(G.str_snr_error_colors);
    text_printf(G.fmt_snr_error, g.snr_ip);
    for (let bit = 0x8000; bit !== 0; bit >>= 1) {
        text_puts((operation & bit) === 0 ? G.str_snr_error_0 : G.str_snr_error_1);
    }
    ui_wait_key_caret();
    text_set_pos(0, y);
    text_puts(G.str_snr_error_blank);
}

function wrong_operation(): s16 {
    snr_error(g.snr_opcode, BOTTOM_LINE);
    return STOP;
}

/** The script goes on `size` bytes further. Reading does that by itself; g.snr_ip is only needed for jumps. */
function advance(size: number): void {
    g.snr_ip = u16(g.snr_ip + size);
}

/** The script goes on at this place. */
function jump(to: u16): void {
    g.snr_ip = to;
    snr_sync_stream();
}

/** The two operands of most operations, as their bits in the operation say: what kind it is, see Operand. */
const right_operand = (operation: u8): u8 => u8((operation >> 2) & 3);
const left_operand = (operation: u8): u8 => u8((operation >> 4) & 3);

// ------------------------------------------------------------ 00 to 3F: a value goes somewhere
/** The lowest two bits: how much of the value. `system`: the second operand is the number of something that the game knows. */
const Size = { word: 0, byte: 1, wrong: 2, system: 3 } as const;

const CHART_COLUMNS = 90;

/** Things that a script can ask for. 0 is the text in g.snr_text_buf, see snr_op_assign. */
const SYSTEM_VALUES: readonly ((() => number) | undefined)[] = [
    undefined,
    () => idiv16(g.hero_fleet.x, 24) + imul16(idiv16(g.hero_fleet.y, 24), CHART_COLUMNS), // the square of the chart where the hero's fleet is
    () => g.date.year,
    () => g.date.month,
    () => g.date.day,
    () => g.cur_port,
    () => g.duel_balance,
    () => g.date.tick,
];

/** Puts one of them into a variable; the text goes to the address in it. False: there is no such thing. */
function assign_system_value(to: u8, target: u8, what: u8): boolean {
    if (what === 0) {
        if (to !== Operand.pointer) {
            return false;
        }
        str_copy(story_var(target), G.snr_text_buf);
        return true;
    }
    const value = SYSTEM_VALUES[what];
    if (value) {
        set_story_var(target, u16(value()));
    }
    return value !== undefined;
}

/**
 * Option `hidden_ports_unmentioned`: what the shared story reads from a person's record. In a port that the hero's story hides, he counts as being nowhere (FFh): so a
 * debtor there (the Bank's job in section 5 draws one of the persons 79 to 119; Jack Diffson lives in Nagasaki) is drawn anew. Option `job_person_exists`: the same
 * for somebody who doesn't exist any more.
 */
function seen_by_story(at: u16): u8 {
    const value = ds.rd8(at);
    const offset = u16(at - PERSONS.base); // below the table it is large
    const is_port = g.snr_vars_ptr === G.snr_shared_vars && offset < PERSONS.count * PERSONS.size && urem16(offset, PERSONS.size) === PERSON_PORT;
    return is_port && (is_unmentioned(value) || is_gone(u8(udiv16(offset, PERSONS.size)))) ? ID_NONE : value;
}

/**
 * A variable, a flag, or the place whose address is in a variable gets a value. Only a number for a variable or for such a place can have two bytes, so this
 * operation is 3 or 4 bytes long. Options `hidden_ports_unmentioned` and `job_person_exists`: see seen_by_story; `halved_fame`: see takes_adventure_fame;
 * `royal_missions`: see is_left_in_peace; `story_gifts`: see goes_to; `duchess_gold`: see takes_savings.
 * @addr 2DFF:514E
 */
export function snr_op_assign(): s16 {
    const { snr_opcode } = g;
    const size = snr_opcode & 3;
    const [from, to] = [right_operand(snr_opcode), left_operand(snr_opcode)];
    const is_flag = to === Operand.flag;
    if (size === Size.wrong || to === Operand.number || (is_flag ? from === Operand.variable || size !== Size.word : from === Operand.flag)) {
        return wrong_operation();
    }
    const [target, operand] = [snr_read_byte(), snr_read_byte()];
    if (size === Size.system) {
        if (!assign_system_value(to, target, operand)) {
            return wrong_operation();
        }
        advance(3);
        return GO_ON;
    }
    withBuffer(4, (tmp) => {
        const source = snr_resolve_src(from, operand, tmp);
        const is_long = !is_flag && size === Size.word && from === Operand.number;
        if (is_long) {
            ds.wr16(source, u16((operand << 8) | snr_read_byte()));
        }
        const result = snr_resolve_dst(to, target, u16(tmp + 2));
        if (is_flag) {
            const on = ds.rd16(source) !== 0 && !is_left_in_peace();
            ds.wr16(source, on ? 0xFFFF : 0); // `source` can be in a table: then this changes it. No script does that
            set_story_flag(target, on);
        } else if (size === Size.word) {
            if (!takes_adventure_fame(result, ds.rd16(source)) && !takes_savings(result, ds.rd16(source))) {
                ds.wr16(result, ds.rd16(source));
            }
        } else if (to === Operand.variable) {
            ds.wr16(result, from === Operand.pointer ? seen_by_story(source) : ds.rd8(source));
        } else {
            const value = ds.rd8(source), at = goes_to(result, value);
            if (at !== undefined) {
                ds.wr8(at, value);
            }
        }
        advance(is_long ? 4 : 3);
    });
    return GO_ON;
}

// ------------------------------------------------------------ 40 to 7F: calculating
/** 16 bits without signs. A division by zero gives FFFFh, and a message. */
const CALCULATE: Readonly<Record<number, (a: u16, b: u16) => u16>> = {
    0x00: (a, b) => u16(a + b),
    0x01: (a, b) => u16(a - b),
    0x02: (a, b) => u16(mul16(a, b)),
    0x03: (a, b) => {
        if (b === 0) {
            snr_error(g.snr_opcode, BOTTOM_LINE);
            return u16(0xFFFF);
        }
        return udiv16(a, b);
    },
    0x20: (a, b) => u16(a | b),
    0x21: (a, b) => u16(a & b),
    0x22: (a, b) => shr16(a, b & 7),
    0x23: (a, b) => shl16(a, b & 7),
};

/** The lowest two bits of a calculation that adds and that subtracts (CALCULATE). */
const Calculation = { add: 0x00, subtract: 0x01 } as const;
const PERSON_PORT = 0x25; // person_t.port

/** The shared story's variables 10, 16 and 17 in its section 0, where the Guild offers jobs: how far, the job's first port, and its destination. */
const Hop = { length: 10, from: 16, to: 17 } as const;

/**
 * Option `hidden_ports_unmentioned`: where the shared story finds a job's destination (section 0: v17 = v16 + v10 or v16 - v10, for Transport Goods, Deliver Letter and
 * the others, also for the list of jobs), a port that the hero's story hides becomes the next one in the same direction that it doesn't hide; past port 99 the
 * nearest one below, but never the job's first port. So the job, the waitress's Job Info and the arrival all have that one.
 */
function job_destination(value: u16, operation: number, target: u8, from: u8, operand: u8): u16 {
    const is_hop = from === Operand.variable && target === Hop.to && operand === Hop.length && (operation === Calculation.add || operation === Calculation.subtract);
    return is_hop && is_unmentioned(value) ? mentioned_from(u8(value), operation === Calculation.add, u8(story_var(Hop.from))) : value;
}

/** What the port's options change of a calculation with a variable: in section 0 of the shared story, where it finds the jobs and draws the next mission (v30 += 6 is its last step for that). */
function by_options(value: u16, operation: number, target: u8, from: u8, operand: u8): u16 {
    if (g.snr_vars_ptr !== G.snr_shared_vars || g.snr_section !== 0) {
        return value;
    }
    const is_mission = from === Operand.number && target === Var.next_mission && operation === Calculation.add && operand === FIRST_MISSION;
    return is_mission ? drawn_mission(value) : job_destination(value, operation, target, from, operand);
}

/**
 * Calculates with a variable, or with the byte whose address is in a variable; the result goes there, too. The second operand is a byte unless it is a variable, and
 * a flag counts as FFh or 0. Options: see by_options.
 * @addr 2DFF:534E
 */
export function snr_op_arith(): s16 {
    const { snr_opcode } = g;
    const from = right_operand(snr_opcode);
    const to = u8(left_operand(snr_opcode) & 1);
    const [target, operand] = [snr_read_byte(), snr_read_byte()];
    withBuffer(4, (tmp) => {
        const source = snr_resolve_src(from, operand, tmp);
        const result = snr_resolve_dst(to, target, u16(tmp + 2));
        const a = to === Operand.variable ? ds.rd16(result) : ds.rd8(result);
        const b = from === Operand.variable ? ds.rd16(source) : ds.rd8(source);
        const operation = snr_opcode & 0x23;
        const value = to === Operand.variable ? by_options(CALCULATE[operation]!(a, b), operation, target, from, operand) : CALCULATE[operation]!(a, b);
        if (to === Operand.variable) {
            ds.wr16(result, value);
        } else {
            ds.wr8(result, u8(value));
        }
    });
    advance(3);
    return GO_ON;
}

// ------------------------------------------------------------ 80 to BF: comparing
/** One of the lowest two bits' values, see IS_TRUE. */
const Relation = { at_least: 2 } as const;
/** The lowest two bits. If it isn't true, the script jumps. */
const IS_TRUE: readonly ((a: u16, b: u16) => boolean)[] = [(a, b) => a === b, (a, b) => a !== b, (a, b) => a >= b, (a, b) => a <= b];

/** Two flags, or a flag and the lowest bit of the operation. */
function compare_flags(operation: u8): { readonly goes_on: boolean; readonly size: number } {
    const flag = story_flag(snr_read_byte());
    return right_operand(operation) === Operand.flag
        ? { goes_on: flag === story_flag(snr_read_byte()), size: 5 }
        : { goes_on: flag === ((operation & 1) !== 0), size: 4 };
}

/** Buy Goods: the most that the head trader pays in advance, and what is left of that number in the script, where a comparison has room for one byte. */
const Advance = { most: 10_000, in_script: 0x10 } as const;

/**
 * Option `buy_goods_advance`: the number with which the script compares a variable. In the shared story's section 2 (offset 0x94 of its first part) that is the
 * advance for Buy Goods: if it isn't below this number, it becomes 10,000.
 */
function compared_number(value: u16, relation: number, left: u8, target: u8, right: u8): u16 {
    const is_advance = opt.buy_goods_advance && g.snr_vars_ptr === G.snr_shared_vars && g.snr_section === Job.buy_goods && relation === Relation.at_least &&
        left === Operand.variable && target === Var.advance && right === Operand.number && value === Advance.in_script;
    return is_advance ? u16(Advance.most) : value;
}

/**
 * Goes on if a comparison is true, else jumps. Variables or words whose address is in a variable, without signs; or flags, which can only be equal or not.
 * Option `buy_goods_advance`: see compared_number.
 * @addr 2DFF:5488
 */
export function snr_op_compare(): s16 {
    const { snr_opcode } = g;
    const relation = snr_opcode & 3;
    const [right, left] = [right_operand(snr_opcode), left_operand(snr_opcode)];
    if (left === Operand.number || (left === Operand.flag && (right < Operand.flag || relation > 1))) {
        return wrong_operation();
    }
    let result: ReturnType<typeof compare_flags>;
    if (left === Operand.flag) {
        result = compare_flags(snr_opcode);
    } else {
        const [a, b] = [snr_read_byte(), snr_read_byte()];
        result = withBuffer(4, (tmp) => {
            const source = snr_resolve_src(right, b, tmp);
            const other = snr_resolve_dst(left, a, u16(tmp + 2));
            return { goes_on: IS_TRUE[relation]!(ds.rd16(other), compared_number(ds.rd16(source), relation, left, a, right)), size: 5 };
        });
    }
    const to = snr_fetch_word();
    if (result.goes_on) {
        advance(result.size);
    } else {
        jump(to);
    }
    return GO_ON;
}

// ------------------------------------------------------------ C0 to FF: something happens
interface Action {
    /** Its length in bytes. */
    readonly size: number;
    /** Reads the operands and does it. */
    readonly run: () => void;
}

/** A field of a record of a table: its address goes into a variable. `index`: the number of the record, from what is written in the script. */
const address_of_field = (index: (operand: u8) => u8): Action => ({
    size: 5,
    run: () => {
        const [variable, group, record, field] = [snr_read_byte(), snr_read_byte(), index(snr_read_byte()), snr_read_byte()];
        set_story_var(variable, snr_record_field_ptr(group, record, field));
    },
});

/** An operation with one operand, or with two. */
const with_one = (run: (a: u8) => void): Action => ({ size: 2, run: () => run(snr_read_byte()) });
const with_two = (run: (a: u8, b: u8) => void): Action => ({ size: 3, run: () => run(snr_read_byte(), snr_read_byte()) });

/**
 * Where in its part the story asked for the next chapter the last time (operation F1), for option `journal_jobs`: the place says how a job has ended.
 * @unsaved read right after the run that has set it
 */
export const chapter_end = { at: 0 as u16 };

const ACTIONS: Readonly<Record<number, Action>> = {
    // what one sees and hears
    0xC0: with_one(snr_panel_open),
    0xC3: { size: 1, run: snr_panel_close_top },
    0xC4: { size: 1, run: snr_panels_close_all },
    0xC5: with_one(snr_panel_select),
    0xC7: { size: 1, run: ui_wait_key_caret },
    0xC8: {
        size: 3,
        run: () => {
            snr_load_mes_expanded(snr_fetch_word());
            snr_print_message_paged();
        },
    },
    0xC9: {
        size: 4,
        run: () => {
            const variable = snr_read_byte();
            snr_op_menu(variable, snr_build_menu_lines(snr_fetch_word()));
        },
    },
    0xCA: with_one(snr_play_music),
    0xCB: { size: 6, run: () => snr_cmd_event_picture(snr_fetch_word(), snr_fetch_word(), snr_read_byte()) },
    0xCC: { size: 3, run: () => snr_panel_draw_portrait(snr_fetch_word()) },
    0xCD: with_one((variable) => snr_panel_draw_portrait(story_var(variable))),

    // addresses, texts, random numbers
    0xD0: address_of_field((variable) => u8(story_var(variable))),
    0xDC: address_of_field((record) => record),
    0xD4: { size: 3, run: () => snr_load_mes_expanded(snr_fetch_word()) },
    0xEB: { size: 4, run: () => snr_random(snr_read_byte(), snr_fetch_word()) },
    0xEC: with_one(snr_rng_restore),
    0xED: with_one(snr_rng_save),

    // gold, goods, ships, people
    0xE2: with_two(snr_load_goods),
    0xE3: with_two(snr_unload_goods),
    0xE4: with_one(snr_gold_set),
    0xE6: with_one(snr_gold_add),
    0xE7: with_one(snr_gold_sub),
    0xEA: with_one(snr_gold_ingots),
    0xEE: with_one(snr_free_cargo),
    0xF9: with_two((type) => snr_create_pending_ship(type)),
    0xFA: {
        size: 4,
        run: () => {
            snr_read_byte(); // the type of the ship again
            snr_load_mes_expanded(snr_fetch_word());
            snr_commission_ship();
        },
    },
    0xFB: with_one(snr_add_mate),
    0xFC: with_two(snr_op_barmaid_love),
    0xD1: with_one(snr_fleet_recompute_course),
    0xE8: with_one(snr_op_duel),

    // where the story goes on after this run
    0xF0: {
        size: 1,
        run: () => {
            g.snr_req_subsection = 1;
        },
    },
    0xF1: {
        size: 1,
        run: () => {
            g.snr_req_section = 1;
            chapter_end.at = g.snr_ip;
        },
    },
    0xF4: {
        size: 1, // really 2, but it doesn't matter: the game is over
        run: () => {
            const ending = snr_read_byte();
            pal_fade_to_black();
            game_ending(ending);
        },
    },
    0xFF: { size: 1, run: () => undefined },
};
/** Where the shared story's section 0 jumps over the Guild's list, because it has just drawn a mission of the ruler's, and where the list is. */
const OVER_LIST = { jump: 0x013C, list: 0x013F } as const;
/**
 * Where a jump goes. Options `jobs_while_ruler_waits` and `guild_jobs`: whenever the hero comes into a Guild and has fame enough for a mission, the original's story draws only that, and
 * the list of jobs stays as it was the last time, in every Guild, until he has seen his ruler. With one of them it goes on with the list.
 */
function jump_target(to: u16): u16 {
    const is_over_list = g.snr_ip === OVER_LIST.jump && g.snr_vars_ptr === G.snr_shared_vars && g.snr_section === 0 && g.snr_subsection === 0;
    return is_over_list && (opt.jobs_while_ruler_waits || opt.guild_jobs) ? OVER_LIST.list : to;
}

/** Operations that do something with the run itself. */
const Control = { formatter: 0xD9, question: 0xE9, stop: 0xF2, nothing_else_here: 0xF8, jump: 0xFE } as const;

/**
 * Everything that happens in a story. `result`: address of what snr_run returns; operation F8 puts 0 there. Options `royal_missions`: a refusal of the ruler's mission can be free;
 * `jobs_while_ruler_waits`: see jump_target.
 * @addr 2DFF:5617
 */
export function snr_op_action(result: u16): s16 {
    const { snr_opcode } = g;
    switch (snr_opcode) {
        case Control.stop:
            advance(1);
            return STOP;
        case Control.nothing_else_here:
            ds.wr16(result, 0);
            advance(1);
            return GO_ON;
        case Control.jump:
            jump(jump_target(snr_fetch_word()));
            return GO_ON;
        case Control.question:
            snr_store_yes_no_flag(snr_read_byte());
            advance(2);
            if (overlooks_refusal_in_story()) { // option `royal_missions`: on to the end of the mission, without what the script does to the hero for it
                jump(refusal_ends_at(g.snr_section));
            }
            return GO_ON;
        case Control.formatter: {
            const [table, kind] = [snr_read_byte(), snr_read_byte()];
            advance(3);
            snr_panels_close_all();
            call_far(g.snr_d9_tables(table), kind);
            return GO_ON;
        }
    }
    const action = ACTIONS[snr_opcode];
    if (!action) {
        wrong_operation();
        advance(1);
        return STOP;
    }
    action.run();
    advance(action.size);
    return GO_ON;
}

// ------------------------------------------------------------ a run
const FLAG_BYTES = 4;
/** More operations than any run needs that ends: the longest loops go through a table once, or draw until they have found a person or a port. */
const ENDLESS = 1_000_000;

/** The four kinds, by the two highest bits of an operation. */
const OPERATIONS: readonly ((result: u16) => s16)[] = [snr_op_assign, snr_op_arith, snr_op_compare, snr_op_action];

/**
 * Runs the story from g.snr_ip on until it stops. If it has asked for that, it goes on with the next part or chapter the next time; all flags are cleared for a new
 * chapter. A loop without an end, in which the original hangs, ends the program (DosFatal): the search for a treasure when none is left, and that for the place of one that isn't in the game
 * (core.md section 5). Returns 0 if nothing else is to happen here now (operation F8): the hero doesn't get to speak to anyone in the building, or a battle doesn't take place.
 * @addr 2DFF:595F
 */
export function snr_run(): s16 {
    host.sailing("covered"); // for the page's Speed at sea: a story is never sailing, until the next step of the time at sea
    g.snr_req_subsection = 0;
    g.snr_req_section = 0;
    const returns = withBuffer(2, (result) => {
        ds.wr16(result, 1);
        let count = 0;
        do {
            if (++count > ENDLESS) {
                throw new DosFatal("a story is looking for something that isn't there any more, and never stops");
            }
            g.snr_opcode = snr_read_byte();
        } while (OPERATIONS[g.snr_opcode >> 6]!(result) !== STOP);
        return ds.rd16(result);
    });
    snr_panels_close_all();
    if (g.snr_req_subsection !== 0) {
        g.snr_subsection = u8(g.snr_subsection + 1);
        snr_load_section();
    }
    if (g.snr_req_section !== 0) {
        g.snr_section = u8(g.snr_section + 1);
        g.snr_subsection = 0;
        for (let i = 0; i < FLAG_BYTES; i++) {
            ds.wr8(g.snr_flags_ptr + i, 0);
        }
        snr_load_section();
    }
    return s16(returns);
}
