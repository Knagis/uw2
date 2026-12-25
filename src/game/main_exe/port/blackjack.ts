// Black Jack in the Pub (port.md section 5). The hero plays against a dealer. An ace counts 11 or 1, jack, queen and king 10. The hero sees only his own first
// card when he bets 10 to 500 gold. With the same total the dealer wins. Some hands are worth more than others, for the dealer, too.
import { G, g } from "../../gen/globals.ts";
import { gfx_fill_rect } from "../../kl/gfx/fill.ts";
import { gfx_put_planar } from "../../kl/gfx/planar.ts";
import { rand_n } from "../../kl/math.ts";
import { text_set_pos } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { timer_wait } from "../../kl/timer/timer.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { gfxContext } from "../../machine/gfx_trace.ts";
import { ds } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { s16, s32, u16, u32, u8, udiv16, urem16 } from "../../x86/int.ts";
import { lmul } from "../../x86/longmath.ts";
import { text_print_message } from "../core/messages.ts";
import { opt } from "../options.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ui_menu, ui_yes_no } from "../ui/menu.ts";
import { starting_with, ui_number_pad } from "../ui/number_pad.ts";
import { gfx_draw_sailor_portrait, kao_draw_random } from "../ui/portraits.ts";
import { ui_draw_frame } from "../ui/window.ts";
import { can_bet, gamble_max_bet, gambler_says, last_bet, LEAST_BET, result_of_visit, write_gold, write_gold_numbers } from "./gambling.ts";
import { take_gold } from "./gold.ts";

// A card is a number: 13 * suit + rank. Ranks: 0 ace, 1 to 9 the numbers 2 to 10, 10 jack, 11 queen, 12 king.
const CARDS = 52, RANKS = 13; // not a table size
const ACE = 0, TEN = 9, JACK = 10;
/** The back of a card, a fifth suit. */
const BACK = 52; // not a table size
const BACKS = 4;
const DEALT = 24; // cards that a round needs at most

const rank_of = (card: u8): u8 => u8(urem16(card, RANKS));
const suit_of = (card: u8): u8 => u8(udiv16(card, RANKS));

/** Where things are: the dealer at the top, the hero below. */
const CARDS_X = 23, NEXT_CARD = 5; // columns
const DEALER_Y = 112, HERO_Y = 328;
const TEXT_X = 32, TEXT_Y = 16, GOLD_Y = 256;
const WHITE = 7, TABLE_COLOR = 4;

const BUST = 21; // more than this is too much
const ENOUGH = 17; // for the dealer

/** Shuffles a pack of cards and deals the first ones. A card changes places with any other one, four times through the pack. @addr 2DFF:0D58 */
export function gamble_bj_shuffle(cards: u8[]): void {
    const pack: u8[] = [...Array(CARDS).keys()];
    for (let i = 0; i < 4 * CARDS; i++) {
        const [a, b] = [urem16(i, CARDS), rand_n(CARDS)];
        [pack[a], pack[b]] = [pack[b]!, pack[a]!];
    }
    for (let i = 0; i < DEALT; i++) {
        cards[i] = pack[i]!;
    }
}

/** Takes away what the dealer has said. @addr 2DFF:0DC0 */
export function gamble_bj_clear_text(): void {
    gfx_fill_rect(TEXT_X, TEXT_Y, 26, 88, WHITE);
}

/** Takes away all texts and cards. @addr 2DFF:0DDD */
export function gamble_bj_clear_tables(): void {
    gamble_bj_clear_text();
    gfx_fill_rect(22, 104, 36, 64, TABLE_COLOR);
    gfx_fill_rect(TEXT_X, 232, 26, 88, WHITE);
    gfx_fill_rect(22, 320, 36, 64, TABLE_COLOR);
}

const CARD_SIZE = 0x300; // bytes of a picture
/** What is written in the corner of a card: "A", "2", ..., "10", "J", "Q", "K". */
const rank_text = (rank: u8): u16 => u16(G.str_card_ranks + 2 * rank + (rank > TEN ? 1 : 0)); // "10" has one letter more

/** Draws a card with its corner at x_col, y. The suits are pictures: spades, and three others; the rank is written on it. @addr 2DFF:0E36 */
export function gamble_bj_draw_card(x_col: s16, y: s16, card: s16): void {
    const [suit, rank] = [suit_of(u8(card)), rank_of(u8(card))];
    const is_back = suit === BACKS;
    gfxContext.during({ playing_card: is_back ? undefined : { suit, rank } }, () => {
        gfx_put_planar(u16(x_col), u16(y), 4, 48, 0, u16(g.gamble_gfx + u16(CARD_SIZE * suit)));
        text_set_pos(x_col, y);
        if (!is_back) {
            text_printf(G.fmt_card, rank_text(rank));
        }
    });
}

/** What a card counts: 1 for an ace, 10 for jack, queen and king. @addr 2DFF:10C4 */
export function gamble_bj_card_value(card: u8): u8 {
    return u8(Math.min(rank_of(card) + 1, 10));
}

/** The total of the first `count` values. If there is an ace, one of them counts 11 instead of 1, as long as that isn't too much. @addr 2DFF:0EE0 */
export function gamble_bj_hand_value(count: s16, values: readonly u8[]): s16 {
    const hand = values.slice(0, count);
    const total = hand.reduce((sum, value) => sum + value, 0);
    return s16(hand.includes(1) && total <= BUST - 10 ? total + 10 : total);
}

/** The dealer says something in his corner. */
function dealer_says(id: u16): void {
    gambler_says(() => text_print_message(id));
}
/** The same, in place of what he said before. */
function dealer_says_next(id: u16): void {
    gamble_bj_clear_text();
    text_set_pos(TEXT_X, TEXT_Y);
    dealer_says(id);
}

/**
 * Shows the hero's first card and asks for his bet, which the dealer takes at once. Esc isn't allowed. Returns the bet. Option `pad_last_bet`: the number pad begins with
 * the last bet.
 * @addr 2DFF:0F1C
 */
export function gamble_bj_place_bet(card: u8): s32 {
    gamble_bj_draw_card(CARDS_X, DEALER_Y, BACK);
    gamble_bj_draw_card(CARDS_X, HERO_Y, card);
    write_gold(TEXT_X, GOLD_Y);
    const most = gamble_max_bet();
    text_set_pos(TEXT_X, 300);
    text_print_message(995);
    text_set_pos(TEXT_X, TEXT_Y);
    dealer_says(962);
    g.numpad_cancellable = 0;
    const bet = starting_with(last_bet.start(most), () => ui_number_pad(LEAST_BET, most));
    last_bet.placed(bet);
    text_set_pos(TEXT_X + 5, 300);
    text_printf(G.fmt_bj_stakes, bet);
    gamble_bj_clear_text();
    text_set_pos(TEXT_X, TEXT_Y);
    g.text_left = TEXT_X;
    g.text_right = 56;
    dealer_says(bet < 20 ? 963 : bet <= 200 ? 965 : 964); // not a table size
    take_gold(bet);
    write_gold_numbers(TEXT_X, GOLD_Y, G.fmt_bj_pieces_bet, G.fmt_bj_ingots_bet);
    return bet;
}

// ------------------------------------------------------------ who wins, and how much
/** Hands that are worth more than others. Only those with a total of 21, except `five_cards`. */
type Special = "black_jack_of_spades" | "black_jack" | "three_sevens" | "sequence" | "five_cards" | undefined;

/** An ace and a jack; an ace and a jack, queen or king. An ace and a 10 is nothing special. */
function black_jack(a: u8, b: u8): Special {
    if (a === ACE && b === JACK || a === JACK && b === ACE) { // both of the first suit
        return "black_jack_of_spades";
    }
    return rank_of(a) > TEN || rank_of(b) > TEN ? "black_jack" : undefined;
}

/**
 * Three cards that are 21 together: three sevens, or three that follow each other in the pack. That's meant for 6, 7, 8 of the same suit, but a queen and a king
 * with the ace of the next suit count, too, and not with their own (option `blackjack_sequence`: with their own, the ace after the king).
 */
function three_cards(cards: readonly u8[]): Special {
    if (cards.every((card) => rank_of(card) === rank_of(cards[0]!))) {
        return "three_sevens";
    }
    const ace_high = (card: u8): number => (rank_of(card) === ACE ? card + RANKS : card); // so it comes after its king
    const [a, b, c] = cards.map((card) => (opt.blackjack_sequence ? ace_high(card) : card)).toSorted((x, y) => x - y);
    return b === a! + 1 && c === b + 1 ? "sequence" : undefined;
}

/** What is special about a hand with this total. `total` is 0 for a hand with too much. */
function special(total: s16, cards: readonly u8[]): Special {
    const rare = total !== BUST ? undefined
        : cards.length === 2 ? black_jack(cards[0]!, cards[1]!)
        : cards.length === 3 ? three_cards(cards) : undefined;
    return rare ?? (cards.length >= 5 && total !== 0 ? "five_cards" : undefined);
}

/** For each hand: how many times his bet the hero gets if he wins with it, and what the dealer says; how much more than the bet he loses if the dealer has it. */
const WORTH: Readonly<Record<NonNullable<Special> | "other", { readonly wins: u8; readonly hero: u16; readonly costs: u8; readonly dealer: u16 }>> = {
    black_jack_of_spades: { wins: 6, hero: 966, costs: 4, dealer: 972 },
    black_jack: { wins: 3, hero: 967, costs: 1, dealer: 973 },
    three_sevens: { wins: 4, hero: 969, costs: 2, dealer: 975 },
    sequence: { wins: 4, hero: 970, costs: 2, dealer: 976 },
    five_cards: { wins: 4, hero: 971, costs: 2, dealer: 977 },
    other: { wins: 2, hero: 968, costs: 0, dealer: 974 },
};

/**
 * The round is over. `hero`, `dealer`: their totals, 0 for too much. `count`: how many cards the hero has. `cards`: the first one is his, the second one the
 * dealer's, then come his others, and from there to number `last` the dealer's. The dealer says who has won, and the hero gets his gold or loses more than his
 * bet, but never more than he has.
 * @addr 2DFF:10D7
 */
export function gamble_bj_settle(hero: s16, dealer: s16, count: s16, bet: s32, cards: readonly u8[], last: s16): void {
    text_set_pos(TEXT_X, TEXT_Y);
    g.text_left = TEXT_X;
    g.text_right = 56;
    if (hero > dealer) {
        const worth = WORTH[special(hero, [cards[0]!, ...cards.slice(2, u16(count + 1))]) ?? "other"];
        dealer_says(worth.hero);
        g.gold = u32(g.gold + lmul(worth.wins, bet));
    } else {
        const worth = WORTH[special(dealer, [cards[1]!, ...cards.slice(u16(count + 1), u16(last + 1))]) ?? "other"];
        dealer_says(worth.dealer);
        g.gold = u32(Math.max(s32(g.gold - lmul(worth.costs, bet)), 0));
    }
    ui_wait_key_caret();
}

// ------------------------------------------------------------ a round
/** The total, to the right of somebody's cards. `y`: its row. */
function write_total(total: s16, y: s16, left: u16): void {
    text_set_pos(49, y);
    g.text_left = left;
    g.text_right = 58;
    text_print_message(978, total);
    g.text_left = left;
    g.text_right = 56;
}

const STAND = 1; // in the menu; 0 = hit

/** Another card? Esc isn't allowed. */
function takes_another(): boolean {
    return withBuffer(4, (items) => {
        ds.wr16(items, G.str_hit);
        ds.wr16(items + 2, G.str_stand);
        return ui_menu(65, 48, 2, items, 0) !== STAND;
    });
}

/**
 * One round: the bet, the hero's cards until he has enough (7 at most) or too many, then the dealer's, until he has 17 or six cards. If six cards are less than
 * 17, he doesn't turn over his first one.
 * @addr 2DFF:13D5
 */
export function gamble_bj_play_hands(): void {
    const cards: u8[] = [];
    gamble_bj_shuffle(cards);
    let next = 2;
    const deal = (hand: u8[], y: s16): s16 => {
        const card = cards[next++]!;
        gamble_bj_draw_card(s16(CARDS_X + NEXT_CARD * hand.length), y, card);
        hand.push(gamble_bj_card_value(card));
        return gamble_bj_hand_value(s16(hand.length), hand);
    };

    const his_values = [gamble_bj_card_value(cards[0]!)];
    const bet = gamble_bj_place_bet(cards[0]!);
    timer_wait(40);
    let hero: s16;
    do {
        hero = deal(his_values, HERO_Y);
        write_total(hero, 300, TEXT_X);
        if (hero > BUST) {
            hero = 0;
            break;
        }
    } while (takes_another() && his_values.length < 7);

    const values = [gamble_bj_card_value(cards[1]!)];
    gamble_bj_clear_text();
    let dealer: s16;
    do {
        dealer = deal(values, DEALER_Y);
    } while (dealer < ENOUGH && values.length < 6);
    if (dealer >= ENOUGH) {
        gamble_bj_draw_card(CARDS_X, DEALER_Y, cards[1]!);
        write_total(dealer, 80, 36);
        dealer = dealer > BUST ? 0 : dealer;
    }
    const gold = g.gold;
    gamble_bj_settle(hero, dealer, s16(his_values.length), bet, cards, s16(next - 1));
    write_gold_numbers(TEXT_X, GOLD_Y, G.fmt_bj_pieces_end, G.fmt_bj_ingots_end);
    gameEvent?.({ kind: "gambled", port: g.cur_port, game: "blackjack", bet, won: s32(g.gold - gold - bet) });
}

/** Black Jack, until the hero has enough of it or not enough gold. @addr 2DFF:15D0 */
export function gamble_blackjack(): void {
    last_bet.forget();
    if (!can_bet()) {
        return;
    }
    g.dealer_face = rand_n(0x3FFF) | 0xC000;
    const gold_before = s32(g.gold);
    ui_draw_frame(21, 8, 38, 168, 2);
    kao_draw_random(CARDS_X, 20, g.dealer_face);
    ui_draw_frame(21, 224, 38, 168, 2);
    gfx_draw_sailor_portrait(CARDS_X, 236, g.hero);
    g.text_left = TEXT_X;
    g.text_right = 56;
    gamble_bj_clear_tables();
    text_set_pos(TEXT_X, TEXT_Y);
    dealer_says(979);
    if (ui_yes_no() === 0) {
        return;
    }
    let goes_on: boolean;
    do {
        gamble_bj_clear_tables();
        gamble_bj_play_hands();
        if (can_bet()) {
            dealer_says_next(981);
            goes_on = ui_yes_no() !== 0;
        } else {
            dealer_says_next(980);
            ui_wait_key_caret();
            goes_on = false;
        }
    } while (goes_on);
    const result = result_of_visit(gold_before);
    if (g.gold === 0) {
        return;
    }
    gamble_bj_clear_text();
    text_set_pos(TEXT_X, TEXT_Y);
    if (result !== undefined) {
        dealer_says(result === "won" ? 982 : 983);
        ui_wait_key_caret();
    }
}
