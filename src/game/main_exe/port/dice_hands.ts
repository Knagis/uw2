// Hands of five dice, and which one is better (port.md section 5). The dice are sorted, but the ones, which count most, are at the beginning: as 6. The order
// of hands is that of poker: five of a kind, four, a full house, three, two pairs, one pair, nothing.
import { g } from "../../gen/globals.ts";
import { s16, u16, type u8 } from "../../x86/int.ts";
import { opt } from "../options.ts";

/** Five dice: 1 to 5 for two to six pips, and 6 for one. While they are thrown, one pip is 0. */
export type Hand = readonly u8[];
export const DICE = 5;

/** What gamble_dice_hand_rank returns: in how many ways two dice are equal. More is better. */
export const Rank = { nothing: 0, pair: 1, two_pairs: 2, three: 3, full_house: 4, four: 6, five: 10 } as const;

/** How good a hand is: one of Rank. @addr 2DFF:1A77 */
export function gamble_dice_hand_rank(dice: Hand): s16 {
    let equal = 0;
    for (let a = 0; a < DICE; a++) {
        for (let b = a + 1; b < DICE; b++) {
            equal += dice[a] === dice[b] ? 1 : 0;
        }
    }
    return s16(equal);
}

/** The first number that is there twice and isn't `skipped`. If there is none, the number before the last one. */
function pair_in(dice: Hand, skipped?: u8): u8 {
    return dice.find((value, i) => value !== skipped && dice.includes(value, i + 1)) ?? dice[DICE - 2]!;
}

/** The number of the first pair. Of two pairs that's the lower one, or the ones. @addr 2DFF:1AA3 */
export function gamble_dice_first_pair(dice: Hand): u8 {
    return pair_in(dice);
}

/** The number of the other pair, if one has the number `first`. @addr 2DFF:1AD0 */
export function gamble_dice_second_pair(first: u8, dice: Hand): u8 {
    return pair_in(dice, first);
}

/** What counts between two hands of the same rank: first one number, then perhaps another. The dice that don't belong to it never count. */
function numbers_that_count(rank: s16, dice: Hand): readonly [u8, u8] {
    switch (rank) {
        case Rank.five:
        case Rank.four:
        case Rank.three:
            return [dice[2]!, 0]; // the one in the middle always belongs to it
        case Rank.full_house:
            return [dice[2]!, gamble_dice_second_pair(dice[2]!, dice)]; // the three, then the two
        case Rank.two_pairs: {
            const first = gamble_dice_first_pair(dice);
            return [first, gamble_dice_second_pair(first, dice)];
        }
        case Rank.pair:
            return [gamble_dice_first_pair(dice), 0];
        default:
            return [0, 0];
    }
}

/** Positive if hand a is better than b, negative if it's worse. Only for hands of the same rank. */
function difference(rank: s16, a: Hand, b: Hand): number {
    const [first_a, second_a] = numbers_that_count(rank, a);
    const [first_b, second_b] = numbers_that_count(rank, b);
    return first_a - first_b || second_a - second_b;
}

/** Two hands of this rank: 0 if `hand` is better, 1 if `other` is, 3 if they are equal. @addr 2DFF:1B03 */
export function gamble_dice_compare(rank: s16, other: Hand, hand: Hand): s16 {
    const better = difference(rank, hand, other);
    return better > 0 ? 0 : better < 0 ? 1 : 3;
}

/** How a round ends. The opponents' ties among themselves count, because they decide who throws first in the next round. */
export const Outcome = {
    player_wins: 0, first_wins: 1, second_wins: 2, opponents_tie: 3, all_tie: 4, player_ties_first: 5, player_ties_second: 6,
} as const;

/** Address of the name of a hand with this rank: "Full House". */
export const name_of = (rank: s16): u16 => g.dice_hand_names(rank === Rank.four ? 5 : rank === Rank.five ? 6 : u16(rank));

/** Who wins by the rules of the game. */
function outcome(first: Hand, second: Hand, player: Hand): s16 {
    const hands = [first, second, player].map((dice) => ({ dice, rank: gamble_dice_hand_rank(dice) }));
    const best = hands.reduce((a, b) => (b.rank - a.rank || difference(a.rank, b.dice, a.dice)) > 0 ? b : a);
    const [one, two, three] = hands.map(({ dice, rank }) => rank === best.rank && difference(rank, dice, best.dice) === 0);
    if (three) {
        return one && two ? Outcome.all_tie : one ? Outcome.player_ties_first : two ? Outcome.player_ties_second : Outcome.player_wins;
    }
    return one && two ? Outcome.opponents_tie : one ? Outcome.first_wins : Outcome.second_wins;
}

/**
 * Who wins: one of Outcome. In some rounds where all three have the same kind of hand the original is wrong, and the player loses, though he should get his bet
 * back, or half as much more (option dice_ties):
 * - Nobody has anything, or the player and the second opponent have the same three or four of a kind: it returns a word that it has never set. There the
 *   address of the name of the last hand is left, which is a negative number and counts as opponents_tie.
 * - All three have the same pair: second_wins.
 *
 * With two pairs each, it can also take the wrong opponent for the winner, or both. That only decides who speaks and who throws first next time.
 * @addr 2DFF:1C3B
 */
export function gamble_dice_compare_hands(first: Hand, second: Hand, player: Hand): s16 {
    const result = outcome(first, second, player);
    const [rank, ...others] = [player, first, second].map(gamble_dice_hand_rank);
    if (opt.dice_ties || others.some((other) => other !== rank)) {
        return result;
    }
    const never_set = s16(name_of(rank!));
    switch (rank) {
        case Rank.nothing:
            return never_set;
        case Rank.three:
        case Rank.four:
            return result === Outcome.player_ties_second ? never_set : result;
        case Rank.pair:
            return result === Outcome.all_tie ? Outcome.second_wins : result;
        case Rank.two_pairs: {
            const [a, b, his] = [first, second, player].map(gamble_dice_first_pair) as [u8, u8, u8];
            if (a === b && a > his) {
                return Outcome.opponents_tie; // it doesn't look at their other pairs
            }
            return a < his && b === his && result === Outcome.second_wins ? Outcome.first_wins : result;
        }
        default:
            return result;
    }
}
