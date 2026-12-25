// Conveniences of part 3a, in port and ashore, on and off, in the running game (decomp repo, docs/port/conveniences.md). With all of them off the game is compared with the original
// elsewhere.
import assert from "node:assert/strict";
import { test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import { DISCOVERIES, DOCK_SLOTS, FLEET_SHIPS, NOBLES, SAVE_HEADER_SIZE, STATE_BASE } from "../src/game/gen/limits.ts";
import { setTextShown, type TextShown } from "../src/game/machine/text_trace.ts";
import { ds } from "../src/game/machine/mem.ts";
import { Post } from "../src/game/main_exe/core/crew.ts";
import { journal_add_entry, LogKind } from "../src/game/main_exe/core/journal.ts";
import { noble_ptr, person_ptr, ship_ptr, ship_slot_ptr, supply_ptr, used_ships_ptr } from "../src/game/main_exe/core/tables.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { is_being_built } from "../src/game/main_exe/port/ships.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { withFleetAt } from "./at_sea.ts";
import { DOWN, ENTER, ESC, giveShip, RIGHT, type Step, UP, type Visit, visit } from "./in_town.ts";
import { Player } from "./live-player.ts";
import { Enough, gameAtSea, liveGame, STREET, toSea, toStreet } from "./live-walk.ts";

const [YES, NO] = [ENTER, ESC];
const downs = (n: number): number[] => Array<number>(n).fill(DOWN);

// ------------------------------------------------------------ figurehead_question
const [LION, HERO, DRAGON] = [4, 6, 8];
/** Shipyard > Remodel > Figurehead for the hero's only ship, which has the Hero, and the player chooses this one. Returns the texts and the figurehead afterwards. */
function figurehead(option: boolean, chosen: number, ...answers: readonly Step[]): { texts: string[]; has: number; gold: number } {
    const steps: Step[] = [["Invest", ...downs(4), ENTER], ["Rename", ENTER], ["Lisboa", ENTER], ["What type are ye", ...downs(chosen - 1), ENTER], ...answers];
    const { texts, seen } = visit(Building.shipyard, steps, {
        setup: () => {
            giveShip();
            supply_ptr(0).figurehead = HERO;
            g.gold = 100_000;
        },
        look: () => [supply_ptr(0).figurehead, g.gold],
        options: option ? ["figurehead_question"] : [],
    });
    const [has, gold] = seen as [number, number];
    return { texts, has, gold };
}
const asked = (texts: readonly string[]): string[] => texts.filter((text) => text.includes("already has"));

test("a figurehead that is worse than the ship's: the Shipyard asks first, NO goes back to the list, YES to the price", () => {
    const { texts, has, gold } = figurehead(true, LION, ["This ship already", NO], ["What type are ye", ...downs(LION - 1), ENTER], ["This ship already", YES], ["The Lion will cost", YES]);
    assert.deepEqual(asked(texts), ["This ship already has the Hero. Buy the Lion all the same?", "This ship already has the Hero. Buy the Lion all the same?"]);
    assert.deepEqual([has, gold], [LION, 100_000 - 8000]);
});

test("the same figurehead: the Shipyard asks too", () => {
    const { texts, has } = figurehead(true, HERO, ["This ship already", YES], ["The Hero will cost", YES]);
    assert.deepEqual(asked(texts), ["This ship already has the Hero. Buy the Hero all the same?"]);
    assert.equal(has, HERO);
});

test("a better figurehead: no question", () => {
    const { texts, has } = figurehead(true, DRAGON, ["The Dragon will cost", YES]);
    assert.deepEqual(asked(texts), []);
    assert.equal(has, DRAGON);
});

test("without the option: no question, the worse one is bought", () => {
    const { texts, has } = figurehead(false, LION, ["The Lion will cost", YES]);
    assert.deepEqual(asked(texts), []);
    assert.equal(has, LION);
});

// ------------------------------------------------------------ search_shows_found
/** A saved game at sea above Caracas, with a village 10 tiles east and 4 south (test/village_destination.test.ts). */
const VILLAGE = 41, FIVE = 0x4C35;
const TO_THE_VILLAGE = [FIVE, ...Array<number>(10).fill(RIGHT), ...downs(4), ENTER];
const at = (address: number): number => SAVE_HEADER_SIZE + address - STATE_BASE;
const FOUND = 0x20, KIND = 7, MONSTER = 5; // discovery_t.flags
/** The game at sea, the village's discovery found before; `change` changes the file further. */
function found(change?: (file: Uint8Array) => void): Uint8Array {
    const file = withFleetAt(gameAtSea(), 0, 1904, 586);
    file[at(DISCOVERIES.base + VILLAGE * DISCOVERIES.size + 6)]! |= FOUND;
    change?.(file);
    return file;
}
const [DISCOVERY_KIND, NOTHING_THERE, NO_FOOD] = [1383, 432, 428]; // messages

/**
 * The fleet sails beside the village (option `village_destination`), the party lands and searches. Returns what is said and shown afterwards, by message number or text, and the
 * sailors on the flagship two seconds after the last key. `ashore` changes the game when the menu of the village is shown.
 */
function search(options: readonly OptionId[], file: Uint8Array, ashore?: () => void): { said: (number | string)[]; sailors: number } {
    const player = toSea(toStreet(new Player()), STREET + 1000);
    const AT_SEA = STREET + 12_000;
    TO_THE_VILLAGE.forEach((key, i) => player.plan({ at: AT_SEA + 300 * i, input: { key } }));
    const steps: Step[] = [["Shall we land at this village?", ENTER], ["Search", ENTER]];
    const said: (number | string)[] = [];
    let [next, end, searched] = [0, Infinity, false];
    setTextShown(({ text, source }: TextShown) => {
        if (searched) {
            said.push(source?.kind === "message" ? source.number : text);
        }
        const step = steps[next];
        if (step && text.startsWith(step[0])) {
            step.slice(1).forEach((key, i) => player.plan({ at: player.real + 1000 + 400 * i, input: { key: key as number } }));
            next++;
            if (next === steps.length) {
                ashore?.();
                searched = true;
                end = player.real + 1000 + 400 + 2000;
            }
        }
    });
    let sailors = 0;
    player.onPublish = () => {
        if (player.real > end) {
            sailors = ship_slot_ptr(0).sailors;
            throw new Enough();
        }
        assert.ok(player.real < AT_SEA + 120_000, `"${steps[next]?.[0]}" didn't come`);
    };
    const { game } = liveGame(player, file);
    ["village_destination", ...options].forEach((id) => setOption(id as OptionId, true));
    try {
        assert.throws(() => game.start(), Enough);
    } finally {
        setTextShown(undefined);
        ["village_destination", ...options].forEach((id) => setOption(id as OptionId, false));
    }
    return { said, sailors };
}

test("Search in a village whose discovery was found: its card again with the option, else \"nothing interesting\"", () => {
    const shown = search(["search_shows_found"], found()).said;
    assert.ok(shown.includes(DISCOVERY_KIND), "the card");
    assert.ok(!shown.includes(NOTHING_THERE));
    const original = search([], found()).said;
    assert.ok(original.includes(NOTHING_THERE));
    assert.ok(!original.includes(DISCOVERY_KIND));
});

test("a monster that was found: its card, and nobody is lost", () => {
    const monster = found((file) => {
        const flags = at(DISCOVERIES.base + VILLAGE * DISCOVERIES.size + 6);
        file[flags] = (file[flags]! & ~KIND) | MONSTER;
    });
    const { said, sailors } = search(["search_shows_found"], monster);
    assert.ok(said.includes(DISCOVERY_KIND));
    assert.equal(sailors, 20);
});

test("without food the first mate says so, also with the option", () => {
    const { said } = search(["search_shows_found"], found(), () => (supply_ptr(0).food = 0));
    assert.ok(said.includes(NO_FOOD));
    assert.ok(!said.includes(DISCOVERY_KIND));
});

// ------------------------------------------------------------ pad_bookkeeper_offer
/** Joao's mates, from the place in the roster on: in his fleet, with these posts. */
/** Persons waiting in ports at the start, who become the hero's mates here. (120 and on are no persons: there the nobles begin.) */
const FIRST_MATE = 100;
function mates(...posts: readonly number[]): void {
    const FLEET_AT = 0x24, FIRST = FIRST_MATE;
    posts.forEach((post, i) => {
        g.set_mate_roster(i, FIRST + i);
        ds.wr8(person_ptr(FIRST + i).p + FLEET_AT, 0);
        person_ptr(FIRST + i).post = post;
    });
}
const ACCOUNTING = 2; // person_t.skills
/** Lisbon's Shipyard has two used Balsas, which cost 1,200 gold; Joao goes as low as 986. */
const [BALSA, LOWEST] = [0, 986];

/**
 * Shipyard > Used Ship, the first one, NO to the price; then the bookkeeper speaks if `bookkeeper`, and the player presses these keys at the number pad. For a ship that he buys he
 * gives the name in `name`.
 */
const used_ship = (bookkeeper: boolean, pad: readonly number[], name?: string): Step[] => [
    ["Invest", DOWN, ENTER], ["Ship Model", ENTER], ["This one was popular", ENTER], ["Will ye buy this one?", YES], ["I'd sell this ship for", NO],
    ...(bookkeeper ? [["I think he'll accept", ENTER]] as Step[] : []), ["Then how much", ...pad],
    ...(name ? [["OK, I give in", ENTER], ["Ship name?", ...[...name].map((c) => c.charCodeAt(0)), ENTER]] as Step[] : []),
];
/** The steps in the Shipyard with a bookkeeper who knows Accounting and a navigator, who become the captains of new ships. Returns the texts, the gold and the ships afterwards. */
function haggle(options: readonly OptionId[], steps: readonly Step[]): { texts: string[]; gold: number; ships: number } {
    const { texts, seen } = visit(Building.shipyard, steps, {
        setup: () => {
            giveShip();
            g.gold = 100_000;
            mates(Post.bookkeeper, Post.navigator);
            person_ptr(FIRST_MATE).skills |= ACCOUNTING;
            used_ships_ptr(0).set_types(1, BALSA);
        },
        look: () => [g.gold, [0, 1, 2].filter((slot) => ship_slot_ptr(slot).status !== 0).length],
        options,
    });
    const [gold, ships] = seen as [number, number];
    return { texts, gold, ships };
}
const pad_shows = (texts: readonly string[], number: number): number => texts.filter((text) => text.trim() === String(number)).length;

test("the number pad begins with the bookkeeper's number, and for the second ship of the same price, too, when the bookkeeper commands the first", () => {
    const { texts, gold, ships } = haggle(["pad_bookkeeper_offer"], [...used_ship(true, [ENTER], "B"), ...used_ship(false, [ENTER], "C")]);
    assert.equal(texts.filter((text) => text.startsWith("I think he'll accept as low as 986")).length, 1, "the bookkeeper speaks once");
    assert.equal(pad_shows(texts, LOWEST), 2);
    assert.deepEqual([gold, ships], [100_000 - 2 * LOWEST, 3]);
});

test("the number is forgotten when the hero leaves the Shipyard", () => {
    const { texts, gold, ships } = haggle(["pad_bookkeeper_offer"], [...used_ship(true, [ENTER], "B"), ["Invest", ESC, 0, 0, 0, 0, 0, UP], ...used_ship(false, [ENTER])]);
    assert.equal(pad_shows(texts, LOWEST), 1);
    assert.ok(texts.some((text) => text === "I can't accept that price." || text.startsWith("Get out of here")), "0 is too little");
    assert.deepEqual([gold, ships], [100_000 - LOWEST, 2]);
});

test("the number pad begins empty without the option", () => {
    const { texts, gold, ships } = haggle([], used_ship(true, [ENTER]));
    assert.equal(pad_shows(texts, LOWEST), 0);
    assert.deepEqual([gold, ships], [100_000, 1]);
});

test("a digit takes the place of the bookkeeper's number; Backspace takes its last digit", () => {
    const digits = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));
    const typed = haggle(["pad_bookkeeper_offer"], used_ship(true, [...digits("1100"), ENTER], "B"));
    assert.equal(typed.gold, 100_000 - 1100);
    const BACKSPACE = 0x0E08;
    const shorter = haggle(["pad_bookkeeper_offer", "number_pad_enter"], used_ship(true, [BACKSPACE, ...digits("9"), ENTER], "B"));
    assert.equal(shorter.gold, 100_000 - 989, "98 and 9");
});

/** Market > Buy Goods, Dye for 145, NO to the price, an offer of 100, and then `pad` at the number pad after the merchant has named his price. Joao without Negotiation. */
function market_haggle(option: boolean, pad: readonly number[], after: readonly Step[]): Visit {
    const NEGOTIATION = 1; // person_t.skills
    return visit(Building.market, [
        ["Buy Goods", ENTER], ["If you don't have", ENTER], ["Rock Salt is the local", 0, 0, DOWN, DOWN, DOWN, RIGHT, ENTER], ["That price", ENTER], ["Dye will cost you 145", NO],
        ["Well then, how much", ...digits("100"), ENTER], ["I can't sell that low. But how about 143", ENTER], ["Well then, how much", ...pad], ...after,
    ], {
        setup: () => {
            giveShip();
            g.gold = 100_000;
            g.hero.skills &= ~NEGOTIATION;
        },
        look: () => g.gold,
        options: option ? ["pad_bookkeeper_offer"] : [],
    });
}

test("in the Market the number pad begins with the price that the merchant has named, which he accepts", () => {
    const on_pad = ({ texts }: Visit): string | undefined => texts[texts.findLastIndex((text) => text.startsWith("Well then, how much")) + 1]?.trim();
    const taken = market_haggle(true, [ENTER], [["You drive a hard bargain", ENTER], ["Lisboa", 0, 0, ENTER], ["How many lots of Dye", ...digits("1"), ENTER], ["", 0, 0, 0]]);
    assert.deepEqual([on_pad(taken), taken.seen], ["143", 100_000 - 143]);
    const original = market_haggle(false, [ENTER], [["Rock Salt is the local", 0]]);
    assert.deepEqual([on_pad(original), original.seen], ["0", 100_000], "an empty pad: 0, and nothing is bought");
});

// ------------------------------------------------------------ pad_present_amount
const option_103 = (on: boolean): OptionId[] => (on ? ["pad_present_amount"] : []);
const F1 = 0x3B00;
const digits = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));

test("Dismiss Crew: the number pad begins with the sailors on board, and Enter keeps them without a question", () => {
    const dismiss = (option: boolean, ...answers: Step[]): Visit => visit(Building.pub, [["Hello Joao", NO], ["Gamble", DOWN, ENTER], ["Ship", ENTER], ...answers], {
        setup: giveShip,
        look: () => ship_slot_ptr(0).sailors,
        options: option_103(option),
    });
    const kept = dismiss(true, ["How many men will you assign", ENTER], ["Ship", ESC]);
    assert.equal(pad_shows(kept.texts.slice(kept.texts.findIndex((text) => text.startsWith("How many men"))), 20), 1, "the number pad shows 20");
    assert.ok(!kept.texts.some((text) => text.includes("will be discharged")));
    assert.equal(kept.seen, 20);
    const original = dismiss(false, ["How many men will you assign", ENTER], ["20 men will be discharged", NO], ["Ship", ESC]);
    assert.equal(original.seen, 20);
});

test("Crew > Transfer Crew: the number pad begins with the sailors on the ship, and Enter keeps them", () => {
    const F2 = 0x3C00;
    const transfer = (option: boolean, pad: readonly number[]): Visit => visit(undefined, [["", F2], ["Change Captain", DOWN, DOWN, ENTER], ["Remaining Crew", 0, 0, ENTER], ["How many men will you assign", ...pad], ["Nav. Look", 0, 0, ESC]], {
        setup: giveShip,
        look: () => ship_slot_ptr(0).sailors,
        options: option_103(option),
    });
    const on_pad = ({ texts }: Visit): string | undefined => texts[texts.findIndex((text) => text.startsWith("How many men will you assign")) + 1]?.trim();
    const kept = transfer(true, [ENTER]);
    assert.deepEqual([on_pad(kept), kept.seen], ["20", 20]);
    const original = transfer(false, [...digits("20"), ENTER]);
    assert.deepEqual([on_pad(original), original.seen], ["0", 20]);
});

test("Recruit Crew: the number pad for a ship begins with its sailors; Up takes the most, as before", () => {
    const recruit = (option: boolean, pad: readonly number[]): Visit => visit(Building.pub, [
        ["Hello Joao", NO], ["Gamble", ENTER], ["You may need", ENTER], ["Shall we recruit", YES], ["Hey!", ENTER], ["We rounded up", ENTER], ["It'll cost you", ...digits("5"), ENTER],
        ["Ship", ENTER], ["Min Crew", ...pad], ["Min Crew", ENTER], ["Ship", ESC],
    ], {
        setup: () => {
            giveShip();
            ship_slot_ptr(0).sailors = 10;
            g.gold = 100_000;
        },
        look: () => ship_slot_ptr(0).sailors,
        options: option_103(option),
    });
    const on_pad = ({ texts }: Visit): string | undefined => texts[texts.findIndex((text) => text.startsWith("Min Crew")) + 1]?.trim();
    const kept = recruit(true, [ENTER]);
    assert.deepEqual([on_pad(kept), kept.seen], ["10", 10]);
    const most = recruit(true, [UP, ENTER]);
    assert.deepEqual([on_pad(most), most.seen], ["10", 15]);
    const original = recruit(false, [UP, ENTER]);
    assert.deepEqual([on_pad(original), original.seen], ["0", 15]);
});

test("Transfer Cargo: the number pad begins with what is on board", () => {
    const transfer = (option: boolean): Visit => visit(undefined, [["", F1], ["Fleet Info", ...downs(6), ENTER], ["Remaining Cargo", 0, 0, 0, ENTER], ["Shot", 0, 0, ENTER, 0, 0, 0, ENTER, 0, 0, 0, ESC, 0, 0, 0, ESC, 0, 0, 0, YES]], {
        setup: giveShip,
        look: () => supply_ptr(0).water,
        options: option_103(option),
    });
    const on_pad = ({ texts }: Visit): string | undefined => texts[texts.findIndex((text) => text === "Shot") + 2]?.trim();
    const kept = transfer(true);
    assert.deepEqual([on_pad(kept), kept.seen], ["30", 300]);
    const original = transfer(false);
    assert.deepEqual([on_pad(original), original.seen], ["0", 0]);
});

test("Load Capacity: the number pads begin with the bunks and the places for guns that the ship has", () => {
    const remodel = (option: boolean, bunks: readonly number[], guns: readonly number[]): Visit => visit(Building.shipyard, [
        ["Invest", ...downs(4), ENTER], ["Rename", DOWN, DOWN, ENTER], ["Lisboa", ENTER], ["It will cost", YES], ["How many bunks", ...bunks], ["Make space for how many guns?", ...guns], ["Is this OK?", YES],
    ], {
        setup: () => {
            giveShip();
            Object.assign(ship_ptr(0), { max_guns: 5, max_sailors: 15, max_cargo: 50 });
            Object.assign(supply_ptr(0), { water: 0, food: 0 }); // the room for cargo can be smaller
            g.gold = 100_000;
        },
        look: () => [ship_ptr(0).max_sailors, ship_ptr(0).max_guns, ship_ptr(0).max_cargo],
        options: option_103(option),
    });
    const on_pads = ({ texts }: Visit): string[] => ["How many bunks", "Make space"].map((question) => texts[texts.findIndex((text) => text.startsWith(question)) + 2]!.trim());
    const kept = remodel(true, [ENTER], [ENTER]);
    assert.deepEqual(on_pads(kept), ["15", "5"]);
    assert.deepEqual(kept.seen, [15, 5, 50]);
    const original = remodel(false, [...digits("15"), ENTER], [ENTER]);
    assert.deepEqual(on_pads(original), ["0", "0"]);
    assert.deepEqual(original.seen, [15, 0, 55]);
});

test("Wages: the number pad begins with the present wages, and Enter keeps them", () => {
    const F2 = 0x3C00;
    const wages = (option: boolean, pad: readonly number[]): Visit => visit(undefined, [["", F2], ["Change Captain", ...downs(4), ENTER], ["Mate", 0, 0, ENTER], ["How much will my new wages", ...pad], ["Thank you", ENTER]], {
        setup: () => {
            giveShip();
            mates(Post.navigator);
            person_ptr(FIRST_MATE).loyalty = 50;
            g.set_mate_wages(0, 30);
        },
        look: () => [g.mate_wages(0), person_ptr(FIRST_MATE).loyalty],
        options: option_103(option),
    });
    const on_pad = ({ texts }: Visit): string | undefined => texts[texts.findIndex((text) => text.startsWith("How much will my new wages")) + 1]?.trim();
    const kept = wages(true, [ENTER]);
    assert.deepEqual([on_pad(kept), kept.seen], ["300", [30, 50]]);
    const original = wages(false, [ENTER, 0, 0, 0, ...digits("300"), ENTER]);
    assert.deepEqual([on_pad(original), original.seen], ["0", [30, 50]], "Enter at once gives 0, which is too little: the pad comes again");
});

const SLOTS = Array.from({ length: FLEET_SHIPS + DOCK_SLOTS.count }, (_, i) => i);
test("a new ship: the number pads begin with the bunks and places for guns of its model", () => {
    const order = (option: boolean, bunks: readonly number[]): Visit => visit(Building.shipyard, [
        ["Invest", ENTER], ["Ho, you can afford", ENTER], ["Ship Model", ENTER], ["This one was popular", ENTER], ["Will you order this model?", YES], ["What kind of hull?", ENTER],
        ["Is this OK?", YES], ["This one will cost you", YES], ["Ship name?", ...digits("N"), ENTER], ["OK, I'll start building", ENTER], ["How many bunks", ...bunks], ["Make space for how many guns?", ENTER], ["Is this OK?", YES],
    ], {
        setup: () => {
            giveShip();
            mates(Post.navigator);
            g.gold = 100_000;
        },
        look: () => {
            const ship = ship_ptr(ship_slot_ptr(SLOTS.find((slot) => is_being_built(ship_slot_ptr(slot)))!).ship);
            return [ship.max_sailors, ship.max_guns];
        },
        options: option_103(option),
    });
    const on_pads = ({ texts }: Visit): string[] => ["How many bunks", "Make space"].map((question) => texts[texts.findIndex((text) => text.startsWith(question)) + 2]!.trim());
    const balsa = order(true, [ENTER]); // the record of the new ship has 15 bunks, as the Balsa of the templates, and the 10 places for guns of the model
    assert.deepEqual(on_pads(balsa), ["15", "10"]);
    assert.deepEqual(balsa.seen, [15, 10]);
    const original = order(false, [...digits("15"), ENTER]);
    assert.deepEqual(on_pads(original), ["0", "0"]);
    assert.deepEqual(original.seen, [15, 0]);
});

// ------------------------------------------------------------ captains_without_jobs
test("a ship from the Shipyard gets a mate without a job as its captain; the bookkeeper keeps his job", () => {
    const buy = (option: boolean): Visit => visit(Building.shipyard, [
        ["Invest", DOWN, ENTER], ["Ship Model", ENTER], ["This one was popular", ENTER], ["Will ye buy this one?", YES], ["I'd sell this ship for", YES], ["Ship name?", ...digits("B"), ENTER],
    ], {
        setup: () => {
            giveShip();
            g.gold = 100_000;
            mates(Post.bookkeeper, Post.navigator);
        },
        look: () => [supply_ptr(1).captain, person_ptr(FIRST_MATE).post, person_ptr(FIRST_MATE + 1).post],
        options: option ? ["captains_without_jobs"] : [],
    });
    assert.deepEqual(buy(true).seen, [FIRST_MATE + 1, Post.bookkeeper, Post.captain]);
    assert.deepEqual(buy(false).seen, [FIRST_MATE, Post.captain, Post.navigator]);
});

// ------------------------------------------------------------ items_sorted
/** Items of the hero, in the order of his inventory: two of them are both called "Telescope". */
const [TELESCOPE, CAT, RAPIER, OTHER_TELESCOPE, DAGGER, SILK_SHAWL] = [27, 25, 3, 24, 0, 50];
const INVENTORY = [TELESCOPE, CAT, RAPIER, OTHER_TELESCOPE, DAGGER, SILK_SHAWL];
const I = 0x1769;

/** The list of the hero's items that `steps` open, as item IDs: what g.list_result has when it is shown. */
function items_listed(options: readonly OptionId[], building: number | undefined, steps: readonly Step[]): number[] {
    const { seen } = visit(building, steps, {
        setup: () => {
            INVENTORY.forEach((item, i) => g.set_inventory(i, item));
            g.gold = 100_000;
        },
        look: () => {
            assert.deepEqual(INVENTORY.map((_, i) => g.inventory(i)), INVENTORY, "the inventory stays as it is");
            return INVENTORY.map((_, i) => g.list_result(i));
        },
        options,
    });
    return seen as number[];
}

test("the hero's items in alphabetical order, the same name in the order of the inventory; the inventory stays as it is", () => {
    const info = (options: readonly OptionId[]): number[] => items_listed(["more_shortcuts", ...options], undefined, [["", I]]);
    assert.deepEqual(info(["items_sorted"]), [CAT, DAGGER, RAPIER, SILK_SHAWL, TELESCOPE, OTHER_TELESCOPE]);
    assert.deepEqual(info([]), INVENTORY);
});

test("the same order where he sells items", () => {
    const sell = (options: readonly OptionId[]): number[] => items_listed(options, Building.item_shop, [["Sell", DOWN, ENTER]]);
    assert.deepEqual(sell(["items_sorted"]), [CAT, DAGGER, RAPIER, SILK_SHAWL, TELESCOPE, OTHER_TELESCOPE]);
    assert.deepEqual(sell([]), INVENTORY);
});

test("the same order for a present to the waitress", () => {
    const [SILK_SCARF, AQUA_TIARA] = [57, 52];
    const gifts = (options: readonly OptionId[]): number[] => {
        const { seen } = visit(Building.pub, [["Hello Joao", NO], ["Gamble", ...downs(4), ENTER], ["Lucia is our busiest", ENTER], ["Ask Info", DOWN, ENTER]], {
            setup: () => {
                [SILK_SCARF, CAT, SILK_SHAWL, AQUA_TIARA].forEach((item, i) => g.set_inventory(i, item));
                g.gold = 100_000;
            },
            look: () => [0, 1, 2].map((i) => g.list_result(i)),
            options,
        });
        return seen as number[];
    };
    assert.deepEqual(gifts(["items_sorted"]), [AQUA_TIARA, SILK_SCARF, SILK_SHAWL]);
    assert.deepEqual(gifts([]), [SILK_SCARF, SILK_SHAWL, AQUA_TIARA]);
});

// ------------------------------------------------------------ clock_24h and date_dmy
/** 13:20 and 20:20: g.time_tick has three steps in an hour. */
const [AFTERNOON, EVENING] = [40, 61];
const J = 0x246A;

test("24-hour clock: the panel of a town, and the Pocket Watch, which keeps its own minutes", () => {
    const POCKET_WATCH = 23;
    const shown = (options: readonly OptionId[]): string[] => visit(undefined, [["", I], ["Pocket Watch", ENTER], ["Use", DOWN, ENTER]], {
        setup: () => {
            g.set_inventory(0, POCKET_WATCH);
            g.time_tick = EVENING;
        },
        options: ["more_shortcuts", ...options],
    }).texts.filter((text) => /^ *\d+:\d\d/.test(text));
    const panel = (options: readonly OptionId[]): string[] => visit(Building.shipyard, [["Invest"]], {
        setup: () => (g.time_tick = AFTERNOON),
        options,
    }).texts.filter((text) => /^ *\d+:\d\d/.test(text));
    assert.deepEqual(panel(["clock_24h"]), ["  13:20  "]);
    assert.deepEqual(panel([]), [" 1:20 P.M"]);
    assert.deepEqual(shown(["clock_24h"]), ["20:30"]);
    assert.deepEqual(shown(["clock_24h", "pocket_watch_time"]), ["20:20"]);
    assert.deepEqual(shown([]), [" 8:30 PM"]);
});

test("dates as day.month.year in the journal", () => {
    const journal = (options: readonly OptionId[]): string[] => visit(undefined, [["", J]], {
        setup: () => journal_add_entry(LogKind.arrived, 3, 1, 0, 0),
        options: ["more_shortcuts", ...options],
    }).texts.filter((text) => text.includes("1522"));
    assert.deepEqual(journal(["date_dmy"]), ["17.05.1522 "]);
    assert.deepEqual(journal([]), [" 5/17/1522 "]);
});

// ------------------------------------------------------------ charted_share
/** Joao reports to a cartographer, who lives in Lisbon for this test, with whom he has a contract. Returns what the cartographer says. */
function report(option: boolean, known: number, unreported: number, chart_complete = false): string[] {
    const [CARTOGRAPHER, CONTRACT, LISBON, NOWHERE] = [1, 0x10, 0, 0xFE];
    const completes = unreported !== 0 && known >= 3300;
    const steps: Step[] = [
        ["Locate", DOWN, DOWN, ENTER], ...(completes ? [["Fantastic! This completes", ENTER]] as Step[] : []),
        ...(unreported === 0 ? [["You haven't traveled", ENTER]] as Step[] : [["Thank you for all", ENTER], ["Here is your pay", ENTER]] as Step[]),
    ];
    const { texts } = visit(Building.residence, [...steps, ...(option ? [["You have now charted", ENTER]] as Step[] : [])], {
        setup: () => {
            const nobles = Array.from({ length: NOBLES.count }, (_, i) => noble_ptr(i));
            nobles.filter(({ port }) => port === LISBON).forEach((noble) => (noble.port = NOWHERE));
            const cartographer = nobles.find(({ kind }) => kind === CARTOGRAPHER)!;
            cartographer.port = LISBON;
            cartographer.contract |= CONTRACT;
            Object.assign(g, { chart_cells_known: known, chart_cells_unreported: unreported });
            if (chart_complete) { // as complete_world_map leaves it
                const [ROWS, BYTES] = [45, 12];
                for (let row = 0; row < ROWS; row++) {
                    for (let i = 0; i < BYTES; i++) {
                        g.set_explored_grid(row, i, i < BYTES - 1 ? 0xFF : 0xC0);
                    }
                }
            }
        },
        options: option ? ["charted_share"] : [],
    });
    return texts.slice(texts.indexOf("Locate") + 1).filter((text) => !text.startsWith("|"));
}

test("after the payment the cartographer says how much of the world is charted, rounded down", () => {
    assert.deepEqual(report(true, 1000, 10).slice(0, 4), ["Thank you for all your hard work.", "Here is your pay, 800 gold pieces.", "You have now charted 30% of the world.", "Come back again."]);
    assert.deepEqual(report(false, 1000, 10).slice(0, 3), ["Thank you for all your hard work.", "Here is your pay, 800 gold pieces.", "Come back again."]);
});

test("also when there is nothing new; 99 % until he completes the chart, then 100 %", () => {
    assert.deepEqual(report(true, 3299, 0).slice(0, 3), ["You haven't traveled to new areas.", "You have now charted 99% of the world.", "Boldly go where you haven't gone!"]);
    assert.ok(report(true, 3300, 5).includes("You have now charted 100% of the world."), "he completes it now");
    assert.ok(report(true, 4050, 0).includes("You have now charted 99% of the world."), "enough areas, but none to report: not complete yet");
    assert.ok(report(true, 4050, 0, true).includes("You have now charted 100% of the world."), "completed before");
});
