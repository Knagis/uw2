// Dice in the Pub (port.md section 5). The hero plays against two guests, each with five dice and up to three throws. Who likes to can hold some of the dice
// for the next throw; the opponents hold everything that matches. Beating both is worth three times the bet, a tie with one of them one and a half times.
import { G, g } from "../../gen/globals.ts";
import { gfx_fill_rect } from "../../kl/gfx/fill.ts";
import { gfx_put_planar } from "../../kl/gfx/planar.ts";
import { rand_n } from "../../kl/math.ts";
import { text_fill_to, text_puts, text_reset_margins, text_set_margins, text_set_pos } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { timer_wait } from "../../kl/timer/timer.ts";
import { assets } from "../../machine/assets.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { gfxContext } from "../../machine/gfx_trace.ts";
import { ds } from "../../machine/mem.ts";
import { itemLabels } from "../../machine/menu_trace.ts";
import { columnX } from "../../machine/vga.ts";
import { s16, s32, u16, u32, u8, urem16 } from "../../x86/int.ts";
import { ldiv, lmul } from "../../x86/longmath.ts";
import { text_print_message } from "../core/messages.ts";
import { opt } from "../options.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ui_wait_key_no_caret } from "../ui/input.ts";
import { set_forgotten_window, set_hit_rect, ui_yes_no } from "../ui/menu.ts";
import { starting_with, ui_number_pad } from "../ui/number_pad.ts";
import { CANCELLED, Grid, ui_grid_picker } from "../ui/picker.ts";
import { gfx_draw_sailor_portrait, kao_draw_random } from "../ui/portraits.ts";
import { ui_draw_frame } from "../ui/window.ts";
import { DICE, gamble_dice_compare_hands, gamble_dice_hand_rank, type Hand, name_of, Outcome } from "./dice_hands.ts";
import { can_bet, gamble_max_bet, gambler_says, last_bet, LEAST_BET, result_of_visit, write_gold, write_gold_numbers } from "./gambling.ts";
import { take_gold } from "./gold.ts";

/** Who sits at the table, in the order in which they throw: the one at the top left, the one at the right, and the hero below. */
const Who = { first: 0, second: 1, hero: 2 } as const;
const PLAYERS = 3;

const NEXT_DIE = 5; // columns
const WHITE = 7, BLACK = 0;
const GOLD_X = 40, GOLD_Y = 336, STAKES_Y = 304;

/** For each player the corner of his panel, where what he says begins and later the name of his hand, and that of his first die. */
const PLACES = [
    { x_col: 14, y: 12, dice_y: 64 },
    { x_col: 43, y: 140, dice_y: 192 },
    { x_col: 14, y: 268, dice_y: 336 },
] as const;
const HERO_PANEL = { x_col: 2, y: 256, w_cols: 58, h: 144 } as const;

// ------------------------------------------------------------ the table
/** Empties the panel of the first opponent. @addr 2DFF:173A */
export function gamble_dice_clear_top(): void {
    gfx_fill_rect(12, 8, 27, 112, WHITE);
}

/** Empties the panel of the second opponent. @addr 2DFF:1757 */
export function gamble_dice_clear_mid(): void {
    gfx_fill_rect(41, 136, 27, 112, WHITE);
}

/** Empties the panel of the hero. @addr 2DFF:1774 */
export function gamble_dice_clear_table(): void {
    gfx_fill_rect(12, 264, 47, 128, WHITE);
}

/** Everything is ready for a new round: black strips for the dice, and the numbers 1 to 5 above those of the hero. @addr 2DFF:1791 */
export function gamble_dice_round_clear(): void {
    gamble_dice_clear_top();
    gfx_fill_rect(13, 60, 25, 36, BLACK);
    gamble_dice_clear_mid();
    gfx_fill_rect(42, 188, 25, 36, BLACK);
    gamble_dice_clear_table();
    gfx_fill_rect(13, 332, 25, 36, BLACK);
    for (let i = 0; i < DICE; i++) {
        text_set_pos(s16(15 + NEXT_DIE * i), 312);
        text_printf(G.fmt_dice_column, i + 1);
    }
}

/** The next text is said by the first opponent, before or after the game. @addr 2DFF:181C */
export function gamble_text_area_a(): void {
    g.text_right = 39;
    g.text_left = 14;
    text_set_pos(14, 16);
}

/** The next text is said by the second opponent, before or after the game. @addr 2DFF:1831 */
export function gamble_text_area_b(): void {
    g.text_right = 68;
    g.text_left = 43;
    text_set_pos(43, 144);
}

/** The next texts go to the hero's panel. @addr 2DFF:1846 */
export function gamble_text_area_wide(): void {
    g.text_left = 14;
    g.text_right = 59;
}

/** The next text is said by this opponent during a round, in place of what he said before. 0 = the first one, 1 = the second one. @addr 2DFF:1853 */
export function gamble_dice_speaker_panel(speaker: u8): void {
    const { x_col, y } = PLACES[speaker]!;
    g.text_left = x_col;
    g.text_right = x_col + 25;
    gfx_fill_rect(x_col, y, 25, 47, WHITE);
    text_set_pos(x_col, y);
}

/** Takes away the question whether the throw is final. @addr 2DFF:18AD */
export function gamble_clear_speaker_area(): void {
    gfx_fill_rect(14, 268, 25, 44, WHITE);
    text_set_pos(13, 272);
}

/** The three windows with the faces; those of the opponents come out of random parts. @addr 2DFF:18D5 */
export function gamble_dice_draw_windows(): void {
    const any_face = (): u16 => u16(rand_n(0x3FFF) | 0xC000);
    ui_draw_frame(2, 0, 38, 128, 2);
    kao_draw_random(4, 16, any_face());
    ui_draw_frame(40, 128, 38, 128, 2);
    kao_draw_random(68, 144, any_face());
    ui_draw_frame(HERO_PANEL.x_col, HERO_PANEL.y, HERO_PANEL.w_cols, HERO_PANEL.h, 2);
    gfx_draw_sailor_portrait(4, 288, g.hero);
    text_puts(G.str_dice_colors);
}

const DIE_PICTURES = 0xF00, DIE_SIZE = 0x120; // in g.gamble_gfx, behind the cards

/** Draws a die with its corner at x_col, y. `value`: pips - 1. @addr 2DFF:195A */
export function gamble_dice_draw_die(x_col: s16, y: s16, value: s16): void {
    gfxContext.during({ pips: value + 1 }, () => {
        gfx_put_planar(u16(x_col), u16(y), 3, 24, 0, u16(g.gamble_gfx + DIE_PICTURES + u16(DIE_SIZE * value)));
    });
}

// ------------------------------------------------------------ throwing
/** What happens to a die at the next throw. `held` dice can be let go again; `fixed` ones, from earlier throws, can't. */
const State = { free: 0, held: 1, fixed: 2 } as const;

/** Writes "hold" under every die that isn't thrown again. */
function write_held(states: readonly s16[], x_col: s16, y: s16, hold: u16, free: u16): void {
    states.forEach((state, i) => {
        text_set_pos(s16(x_col + NEXT_DIE * i), s16(y + 32));
        write_or_cover(state === State.free ? free : hold, x_col + NEXT_DIE * i + 4);
    });
}

/** Writes a text; if it's only blanks to cover another one, up to the column `end`, however wide a blank is. */
function write_or_cover(text: u16, end: number): void {
    text_printf(text);
    text_fill_to(columnX(end), G.str_space);
}

/**
 * Where the original writes when the player presses Esc after holding dice: it takes 0xFF for the number of a die. 510 bytes behind the states of the dice on its
 * stack are the pictures of the cards, and this is in the first one, for spades.
 */
const WRONG_WORD = 0x1A4;

/** One of its pixels changes its colour: it is blue instead of black in all spades, until the player does it again or leaves the table. */
function flip_pixel_of_card(): void {
    if (opt.dice_esc_pixel) {
        return;
    }
    const at = u16(g.gamble_gfx + WRONG_WORD);
    const word = ds.rd16(at);
    if (word === State.free || word === State.held) {
        ds.wr16(at, u16(1 - word));
        assets.markModified(ds.number, at, 2);
    }
}

/**
 * The player holds a die, or lets it go again. Those that he held before this throw stay held. `die`: 0 to 4, or 0xFF for Esc, which the original treats as a die,
 * too (option dice_esc_pixel).
 * @addr 2DFF:1988
 */
export function gamble_dice_hold(die: s16, x_col: s16, states: s16[], y: s16): void {
    if (die === CANCELLED) {
        flip_pixel_of_card();
    } else if (states[die] !== State.fixed) {
        states[die] = states[die] === State.free ? State.held : State.free;
    }
    write_held(states, x_col, y, G.str_hold_chosen, G.str_free_chosen);
}

/** An opponent holds every die that another one equals. @addr 2DFF:19F9 */
export function gamble_dice_ai_hold(states: s16[], x_col: s16, dice: Hand, y: s16): void {
    dice.forEach((value, i) => {
        if (dice.indexOf(value) !== i || dice.lastIndexOf(value) !== i) {
            states[i] = State.held;
        }
    });
    write_held(states, x_col, y, G.str_hold_opponent, G.str_free_opponent);
}

/** Sorts the first `count` dice by their values, and their states with them. @addr 2DFF:20FE */
export function gamble_dice_sort(states: s16[], count: s16, dice: u8[]): void {
    const pairs = dice.slice(0, count).map((value, i) => ({ value, state: states[i]! }));
    pairs.sort((a, b) => a.value - b.value); // equal ones stay in their order
    pairs.forEach(({ value, state }, i) => {
        dice[i] = value;
        states[i] = state;
    });
}

/** The hero chooses which dice he holds, until he presses Esc. Returns true if he holds all of them: then he needn't throw again. */
function choose_dice(dice: Hand, states: s16[], x_col: s16, y: s16): boolean {
    for (let i = 0; i < DICE; i++) {
        set_hit_rect(i, s16(112 + 40 * i), 336, 24, 24);
    }
    set_forgotten_window(DICE, 8 * HERO_PANEL.x_col, HERO_PANEL.y, 8 * HERO_PANEL.w_cols, HERO_PANEL.h);
    let die: u8;
    do {
        const names = dice.map((value, i) => `${value + 1}${states[i] === State.free ? "" : ", held"}`);
        die = itemLabels.during({ names }, () => ui_grid_picker(DICE, DICE, Grid.cancellable | Grid.box));
        gamble_dice_hold(die, x_col, states, y);
    } while (die !== CANCELLED);
    for (let i = 0; i < DICE; i++) {
        states[i] = states[i] === State.held ? State.fixed : states[i]!;
    }
    return states.every((state) => state === State.fixed);
}

const THROWS = 3;

/**
 * One player throws, up to three times, and holds what he likes. `who`: 0 and 1 are the opponents, 2 is the hero, who can stop earlier. x_col, y: the corner of his
 * first die. The result goes to `dice`, as pips - 1. Returns the first of them.
 * @addr 2DFF:217D
 */
export function gamble_dice_throw(who: u8, x_col: s16, y: s16, dice: u8[]): u8 {
    const states: s16[] = Array(DICE).fill(State.free);
    const place = (i: number): s16 => s16(x_col + NEXT_DIE * i);
    const free = (): number[] => [...states.keys()].filter((i) => states[i] === State.free);
    for (let n = 1; n <= THROWS; n++) {
        if (n > 1) {
            for (const i of free()) {
                gfx_fill_rect(u16(place(i)), u16(y), 3, 32, BLACK);
            }
            timer_wait(20);
        }
        for (const i of free()) {
            dice[i] = u8(rand_n(6));
            gamble_dice_draw_die(place(i), y, dice[i]!);
            timer_wait(20);
        }
        gamble_dice_sort(states, DICE, dice);
        timer_wait(10);
        for (let i = 0; i < DICE; i++) {
            gamble_dice_draw_die(place(i), y, dice[i]!);
        }
        write_held(states, x_col, y, G.str_hold_thrown, G.str_free_thrown);
        if (n === THROWS) {
            break;
        }
        if (who !== Who.hero) {
            gamble_dice_ai_hold(states, x_col, dice, y);
            timer_wait(20);
            continue;
        }
        text_set_pos(16, 288);
        text_print_message(984);
        if (ui_yes_no() !== 0) {
            break;
        }
        text_set_pos(16, 288);
        write_or_cover(G.str_dice_no_question, 36);
        if (choose_dice(dice, states, x_col, y)) {
            break;
        }
    }
    return dice[0]!;
}

// ------------------------------------------------------------ a round
/** An opponent says something in his panel, in place of what he said before. */
function opponent_says(speaker: u8, id: u16, ...args: number[]): void {
    gamble_dice_speaker_panel(speaker);
    go_on(id, ...args);
}
/** What an opponent says goes into the panel that is ready for him. */
function go_on(id: u16, ...args: number[]): void {
    gambler_says(() => text_print_message(id, ...args));
}

/**
 * The hero has named his bet. If it's below 200, the other opponent often proposes to bet up to 50 % more, or up to twice as much if it's below 100. The hero can
 * agree; if he doesn't, `speaker` decides: no, the proposal, or something in between. Returns the bet, never more than `most`.
 * @addr 2DFF:239B
 */
export function gamble_dice_haggle(most: s32, speaker: u8, bet: s32): s32 {
    const other: u8 = speaker === 0 ? 1 : 0;
    if (bet >= 200 || rand_n(4) === 0) { // not a table size
        opponent_says(speaker, 993);
        opponent_says(other, 994);
    } else {
        const tenths = rand_n(bet >= 100 ? 5 : 10) + 1; // not a table size
        const proposal = s32(bet + ldiv(lmul(tenths, bet), 10));
        opponent_says(other, 985, proposal);
        gamble_dice_speaker_panel(speaker);
        if (ui_yes_no() !== 0) {
            bet = proposal;
            go_on(986);
            opponent_says(other, 987);
        } else if (rand_n(3) === 0) {
            go_on(991, bet);
            opponent_says(other, 992);
        } else {
            bet = rand_n(2) === 0 ? ldiv(proposal + bet, 2) : proposal;
            const agreed = bet === proposal;
            go_on(agreed ? 988 : 989, bet);
            opponent_says(other, agreed ? 987 : 990);
        }
    }
    g.text_left = 0;
    g.text_right = 78;
    ui_wait_key_no_caret();
    return s32(Math.min(bet, most));
}

/** Writes what a hand is called: "Full House". `rank`: one of Rank. @addr 2DFF:254A */
export function gamble_dice_print_hand_name(rank: s16, x_col: s16, y: s16): void {
    text_set_pos(x_col, y);
    text_printf(G.fmt_dice_hand, name_of(rank));
}

/** A player throws until he is done, and what he has is written in his panel. */
function take_turn(who: u8): Hand {
    const { x_col, y, dice_y } = PLACES[who]!;
    if (who === Who.hero) {
        gamble_text_area_wide();
    } else {
        gamble_dice_speaker_panel(who);
    }
    const dice: u8[] = [];
    gamble_dice_throw(who, x_col, dice_y, dice);
    const hand = dice.map((value) => (value === 0 ? 6 : value)); // the one is the best
    if (who === Who.hero) {
        gamble_clear_speaker_area();
    }
    gamble_dice_print_hand_name(gamble_dice_hand_rank(hand), x_col, y);
    return hand;
}

/** After the round one of the opponents says something below the name of his hand. */
function comment(speaker: u8, id: u16): void {
    const [x_col, y, right] = speaker === Who.first ? [14, 28, 59] as const : [43, 156, 68] as const;
    text_set_pos(x_col, y);
    g.text_line_height = 16;
    text_set_margins(x_col, right);
    go_on(id);
    g.text_line_height = 18;
    text_reset_margins();
}

/** The round is over: comment, gold, and who throws first in the next one: the winner, or of two with the same hand the one whose turn came earlier. */
function settle(result: s16, bet: s32, first: s16): s16 {
    const pay = (gold: s32): void => {
        g.gold = u32(g.gold + gold);
    };
    switch (result) {
        case Outcome.player_wins:
            comment(Who.second, 997);
            pay(s32(3 * bet));
            return Who.hero;
        case Outcome.first_wins:
            comment(Who.first, 998);
            return Who.first;
        case Outcome.second_wins:
            comment(Who.second, 998);
            return Who.second;
        case Outcome.all_tie:
            comment(Who.second, 999);
            pay(bet);
            return first;
        case Outcome.player_ties_first:
            comment(Who.second, 1000);
            pay(ldiv(3 * bet, 2));
            return first === Who.second ? Who.hero : first;
        case Outcome.player_ties_second:
            comment(Who.first, 1000);
            pay(ldiv(3 * bet, 2));
            return first === Who.first ? Who.second : first;
        default: // opponents_tie, and what was never set
            comment(Who.second, 998);
            return first === Who.hero ? Who.first : first;
    }
}

/**
 * One round: the bet, then each player's throws. `first`: who begins. Returns who begins the next one. Option `pad_last_bet`: the number pad begins with the last bet, as
 * agreed with the other players.
 * @addr 2DFF:2586
 */
export function gamble_dice_round(first: s16): s16 {
    gamble_text_area_wide();
    write_gold(GOLD_X, GOLD_Y);
    const most = gamble_max_bet();
    text_set_pos(GOLD_X, STAKES_Y);
    text_print_message(995);
    const speaker = u8(rand_n(2));
    opponent_says(speaker, 962);
    g.numpad_cancellable = 0;
    const bet = gamble_dice_haggle(most, speaker, starting_with(last_bet.start(most), () => ui_number_pad(LEAST_BET, most)));
    last_bet.placed(bet);
    text_set_pos(GOLD_X, STAKES_Y);
    text_print_message(996, bet);
    take_gold(bet);
    write_gold_numbers(GOLD_X, GOLD_Y, G.fmt_dice_pieces_bet, G.fmt_dice_ingots_bet);

    const hands: Hand[] = [];
    for (let i = 0; i < PLAYERS; i++) {
        const who = u8(urem16(first + i, PLAYERS));
        hands[who] = take_turn(who);
    }
    const result = gamble_dice_compare_hands(hands[Who.first]!, hands[Who.second]!, hands[Who.hero]!);
    g.text_left = 1;
    g.text_right = 78;
    const gold = g.gold;
    const next = settle(result, bet, first);
    gameEvent?.({ kind: "gambled", port: g.cur_port, game: "dice", bet, won: s32(g.gold - gold - bet) });
    gamble_text_area_wide();
    write_gold_numbers(GOLD_X, GOLD_Y, G.fmt_dice_pieces_end, G.fmt_dice_ingots_end);
    return next;
}

// ------------------------------------------------------------ the game
/** Both opponents say something, before or after the game, until the player has read it. */
function both_say(first: u16, second: u16): void {
    gamble_text_area_a();
    go_on(first);
    gamble_text_area_b();
    go_on(second);
    ui_wait_key_caret();
}

/** Dice, until the hero has enough of it or not enough gold. @addr 2DFF:2A09 */
export function gamble_dice(): void {
    last_bet.forget();
    if (!can_bet()) {
        return;
    }
    const gold_before = s32(g.gold);
    gamble_dice_draw_windows();
    gamble_text_area_a();
    go_on(1001);
    if (ui_yes_no() === 0) {
        return;
    }
    gamble_text_area_b();
    go_on(1002);
    ui_wait_key_caret();
    let first: s16 = Who.first;
    let goes_on: boolean;
    do {
        gamble_dice_round_clear();
        first = gamble_dice_round(first);
        ui_wait_key_caret();
        gamble_dice_speaker_panel(u8(rand_n(2)));
        if (can_bet()) {
            go_on(1005);
            goes_on = ui_yes_no() !== 0;
        } else {
            gamble_dice_clear_top();
            gamble_dice_clear_mid();
            both_say(1003, 1004);
            goes_on = false;
        }
    } while (goes_on);
    gamble_dice_clear_top();
    gamble_dice_clear_mid();
    const result = result_of_visit(gold_before);
    if (g.gold === 0 || result === undefined) {
        return;
    }
    if (result === "won") {
        both_say(1006, 1007);
    } else {
        both_say(1008, 1009);
    }
}
