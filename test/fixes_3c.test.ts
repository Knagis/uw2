// The fixes of part 3c (towns and money) where the original can't be patched in a few bytes to do the same: what they change, on and off. The others are compared with the
// original with that place patched (decomp repo, docs/port/part3c.md; tools/port/tests/shops.py, residence.py, palace.py, market.py, parts "options").
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { G, g } from "../src/game/gen/globals.ts";
import { FLEET_SHIPS, GOODS_COUNT, ID_NONE, INVENTORY_SIZE, MATES_MOST } from "../src/game/gen/limits.ts";
import { PALETTE_SIZE } from "../src/game/kl/pal/fade.ts";
import { host } from "../src/game/machine/host.ts";
import { ds } from "../src/game/machine/mem.ts";
import { withBuffer } from "../src/game/machine/stack.ts";
import { textOrigin, textsShownBy, type TextShown } from "../src/game/machine/text_trace.ts";
import { SCREEN_W, screen } from "../src/game/machine/vga.ts";
import { Post } from "../src/game/main_exe/core/crew.ts";
import { pal_select_time_of_day } from "../src/game/main_exe/core/daylight.ts";
import { game_set_hero_record_ptrs } from "../src/game/main_exe/core/hero.ts";
import { game_init_runtime_state } from "../src/game/main_exe/core/newgame.ts";
import { person_ptr, port_economy_ptr, port_ptr, region_prices_ptr, ship_ptr, ship_slot_ptr, ship_type_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { gamble_bj_settle } from "../src/game/main_exe/port/blackjack.ts";
import { cmd_draw_ratio_row, crew_panel_draw_duties } from "../src/game/main_exe/port/crew_menu.ts";
import { fleet_draw_crew_list } from "../src/game/main_exe/port/crew_table.ts";
import { harbor_depart } from "../src/game/main_exe/port/harbor.ts";
import { fleet_ship_info_card } from "../src/game/main_exe/port/info_cards.ts";
import { market_buy_precheck, market_buy_transaction } from "../src/game/main_exe/port/market_buy.ts";
import { goods_at } from "../src/game/main_exe/port/market_prices.ts";
import { tavern_cmd_recruit_crew, ui_draw_ship_crew_card } from "../src/game/main_exe/port/pub_crew.ts";
import { with_red_values } from "../src/game/main_exe/ui/red_value.ts";
import { pal_fade_to_target } from "../src/game/kl/pal/fade.ts";
import { startGame } from "./game-state.ts";
import { Player } from "./typist.ts";

const [ENTER, ESC] = [0x1C0D, 0x011B] as const;
const typed = (text: string): number[] => [...text].map((c) => (c === "\r" ? ENTER : c.charCodeAt(0)));
const OPTIONS: readonly OptionId[] = ["helm_shown_red", "crew_split_rounding", "market_same_goods", "blackjack_sequence", "pub_palette", "lookouts_shown_red"];
const HERO = 3, ANNA = 10, BEN = 11, PORT = 33;

afterEach(() => {
    OPTIONS.forEach((option) => setOption(option, false));
});

/** A new game's memory in a port, the hero with three ships, and two mates who are captains. */
function inPort(): void {
    startGame();
    g.options &= ~1; // no animations
    g.hero_id = HERO;
    game_set_hero_record_ptrs();
    game_init_runtime_state();
    for (let i = 0; i < MATES_MOST; i++) {
        g.set_mate_roster(i, [ANNA, BEN][i] ?? ID_NONE);
    }
    for (let i = 0; i < INVENTORY_SIZE; i++) {
        g.set_inventory(i, ID_NONE);
    }
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        const status = slot < 3 ? 0x10 : 0;
        Object.assign(ship_slot_ptr(slot), { ship: slot, status, sailors: 20, durability: 50, max_durability: 60, power: 40 + slot, turn: 70 + slot, guns: 0 });
        Object.assign(ship_ptr(slot), { type: slot, max_sailors: 50, max_cargo: 100 });
        Object.assign(supply_ptr(slot), { captain: slot < 3 ? [HERO, ANNA, BEN][slot]! : ID_NONE, helm: 30, lookout: 20, load: 0, water: 300, food: 300 });
        for (let i = 0; i < 5; i++) {
            supply_ptr(slot).set_cargo_goods(i, ID_NONE);
        }
    }
    g.hero.post = Post.commodore;
    for (const mate of [ANNA, BEN]) {
        Object.assign(person_ptr(mate), { post: Post.captain, loyalty: 50, sea_level: 0, seamanship: 75 });
    }
    g.cur_port = PORT;
    g.cur_port_economy = port_economy_ptr(PORT);
    g.cur_port_display = port_ptr(PORT);
    g.cur_region_prices = region_prices_ptr(g.cur_port_economy.price_zone);
    g.gold = 1_000_000;
}

// ------------------------------------------------------------ helm_shown_red
/**
 * Each ship has 6 sailors at the helm (30 % of 20). The first needs 10, the second 6, the third 7: so the first and the third are red. With `crowded` the third has 23 sailors,
 * of which 30 % are 6.9: 6 in the original, 7 with option crew_split_rounding, which then counts for the speed, too.
 */
function helmsmen(crowded = false): void {
    inPort();
    [10, 6, 7].forEach((least, type) => (ship_type_ptr(type).min_sailors = least));
    if (crowded) {
        ship_slot_ptr(2).sailors = 23;
    }
}

/** A box of changed pixels: left, top, right, bottom, inclusive. */
type Box = [number, number, number, number];

interface RedChanges {
    /** How the pixels change: "0>2" is from colour 0 to 2. */
    readonly kinds: string[];
    /** The boxes around the changed pixels, one for each line of text (16 pixels). */
    readonly boxes: Box[];
    /** The texts on the screen with the option. */
    readonly texts: TextShown[];
}

/** What the option (helm_shown_red, or `option`) changes in the picture that `draw` makes. */
function redChanges(prepare: () => void, draw: () => void, options: readonly OptionId[] = [], option: OptionId = "helm_shown_red"): RedChanges {
    let texts: TextShown[] = [];
    const picture = (red: boolean): Uint8Array => {
        prepare();
        options.forEach((option) => setOption(option, true));
        setOption(option, red);
        host.attach(new Player([ESC, ESC]));
        texts = textsShownBy(draw);
        return screen.readCopy();
    };
    const [without, coloured] = [picture(false), picture(true)];
    const kinds = new Set<string>();
    const boxes: Box[] = [];
    without.forEach((pixel, i) => {
        if (pixel === coloured[i]) {
            return;
        }
        kinds.add(`${pixel}>${coloured[i]}`);
        const [x, y] = [i % SCREEN_W, Math.floor(i / SCREEN_W)];
        const box = boxes.find(([, top]) => y - top < 16);
        if (box) {
            [box[0], box[2], box[3]] = [Math.min(box[0], x), Math.max(box[2], x), y];
        } else {
            boxes.push([x, y, x, y]);
        }
    });
    return { kinds: [...kinds], boxes, texts };
}

/** Where a number is in a text: of the texts from this template (DGROUP address, or message number), those numbered `rows`; from `column` on, `width` characters wide. */
interface Place {
    readonly template: number | { readonly message: number };
    readonly rows: readonly number[];
    readonly column: number;
    readonly width: number;
}

/** The pixels that change are from black to red, and there is one box of them in each of the places, and nowhere else. */
function redAt({ kinds, boxes, texts }: RedChanges, { template, rows, column, width }: Place): void {
    const source = JSON.stringify(typeof template === "number" ? textOrigin(template).source : { kind: "message", number: template.message });
    const lines = texts.filter((text) => JSON.stringify(text.source) === source);
    assert.ok(lines.length > Math.max(-1, ...rows), `${lines.length} texts of ${source}`);
    assert.deepEqual(kinds, rows.length > 0 ? ["0>2"] : []);
    assert.equal(boxes.length, rows.length, JSON.stringify(boxes));
    rows.forEach((row, i) => {
        const { x, y } = lines[row]!, [left, top, right, bottom] = boxes[i]!;
        const inside = left >= x + 8 * column && right < x + 8 * (column + width) && top >= y && bottom < y + 16;
        assert.ok(inside, `box ${JSON.stringify(boxes[i])} of row ${row}, which begins at ${x}, ${y}: "${lines[row]!.text}"`);
    });
}

test("helm_shown_red in Assign Crew: the number at the helm, not its percentage, in red where it's too small", () => {
    for (const [slot, red] of [[0, true], [1, false], [2, true]] as const) {
        const changes = redChanges(helmsmen, () => {
            g.text_left = 51;
            crew_panel_draw_duties(); // and the colours: black on white
            cmd_draw_ratio_row(slot);
        });
        redAt(changes, { template: G.fmt_crew_helm, rows: red ? [0] : [], column: 0, width: 4 }); // "%4d :%3d%%"
    }
});

test("helm_shown_red in the table of the fleet: the first column of the rows of the first and the third ship", () => {
    redAt(redChanges(helmsmen, fleet_draw_crew_list), { template: G.fmt_crew_list_row, rows: [0, 2], column: 0, width: 3 }); // "%3d  %3d  ..."
});

test("helm_shown_red on the card of Ship Info and on the Pub's card of the crew", () => {
    for (const [slot, red] of [[0, true], [1, false], [2, true]] as const) {
        redAt(redChanges(helmsmen, () => fleet_ship_info_card(slot, 15)), { template: G.fmt_ship_info_helm, rows: red ? [0] : [], column: 15, width: 3 }); // "Navigation     %3d"
        redAt(redChanges(helmsmen, () => ui_draw_ship_crew_card(slot)), { template: { message: 1397 }, rows: red ? [0] : [], column: 12, width: 3 }); // "Navigation  %3d"
    }
});

test("helm_shown_red in the table of Harbor > Sail", () => {
    redAt(redChanges(helmsmen, harbor_depart), { template: { message: 1391 }, rows: [0, 2], column: 10, width: 3 }); // "%-8s  %3d ..."
});

test("helm_shown_red with crew_split_rounding: red where the number that counts for the speed is too small", () => {
    const red = (options: readonly OptionId[]): number => redChanges(() => helmsmen(true), fleet_draw_crew_list, options).boxes.length;
    assert.equal(red([]), 2, "6 of 23 at the helm, which need 7");
    assert.equal(red(["crew_split_rounding"]), 1, "7 of 23");
});

test("helm_shown_red: the texts stay as they are, for a screen reader", () => {
    const texts = (red: boolean): string[] => {
        helmsmen();
        setOption("helm_shown_red", red);
        host.attach(new Player([ESC]));
        return textsShownBy(() => {
            fleet_draw_crew_list();
            fleet_ship_info_card(0, 15);
        }).map(({ text, source }) => `${JSON.stringify(source)} ${text}`);
    };
    assert.deepEqual(texts(true), texts(false));
});

test("helm_shown_red: the copy of a template with values in red, and the colour before each after it", () => {
    inPort();
    const red = (template: string, n: number | readonly boolean[], color: number): string => withBuffer(template.length + 1, (fmt) => {
        [...template, "\0"].forEach((c, i) => ds.wr8(fmt + i, c.charCodeAt(0)));
        g.text_color = color;
        return with_red_values(fmt, typeof n === "number" ? Array.from({ length: n + 1 }, (_, i) => i === n) : n, (copy) => {
            let text = "";
            for (let p = copy; ds.rd8(p) !== 0; p++) {
                text += String.fromCharCode(ds.rd8(p));
            }
            return text.replaceAll("\x1B", "^");
        });
    });
    assert.equal(red("%d", 0, 7), "^C2%d^C7");
    assert.equal(red("\x1BC1Navigation \x1BC0    %3d", 0, 7), "^C1Navigation ^C0    ^C2%3d^C0");
    assert.equal(red("\x1BC1%3d", 0, 0), "^C1^C2%3d^C1", "a colour right before the value");
    assert.equal(red("%%%-8s  %ld%%x", 1, 3), "%%%-8s  ^C2%ld^C3%%x", "%% is no value");
    assert.equal(red("\x1BW%d", 0, 0), "^W^C2%d^C0", "ESC W has no parameter");
    assert.equal(red("%%d %d", 0, 0), "%%d ^C2%d^C0", "%%d is no value");
    assert.equal(red("\x1B=a%d%d", 0, 0), "^=a%d^C2%d^C0", "ESC = has two");
    assert.equal(red("\x1BB7%d %d", 2, 0), "^B7%d %d", "there is no third value");
    assert.equal(red("%3d  %3d  %3d", [true, true], 0), "^C2%3d^C0  ^C2%3d^C0  %3d", "two values: lookouts_shown_red with helm_shown_red");
    assert.equal(red("%-8s  %3d  %3d", [false, false, true], 7), "%-8s  %3d  ^C2%3d^C7");
});

// ------------------------------------------------------------ lookouts_shown_red
/**
 * On lookout: 14 sailors on the first ship (35 % of 40), 12 on the second (30 % of 40), 13 on the third (22 % of 60), so the first and the third are red. With `rounding`
 * the second has 37 sailors, of which 34 % are 12.58: 12 in the original, 13 with option crew_split_rounding, whose numbers Crew shows then.
 */
function lookouts(rounding = false): void {
    inPort();
    ([[40, 35], [rounding ? 37 : 40, rounding ? 34 : 30], [60, 22]] as const).forEach(([sailors, percent], slot) => {
        ship_slot_ptr(slot).sailors = sailors;
        supply_ptr(slot).lookout = percent;
    });
}
const LOOKOUTS: OptionId = "lookouts_shown_red";

test("lookouts_shown_red in Assign Crew: the number on lookout, not its percentage, in red where it's above 12", () => {
    for (const [slot, red] of [[0, true], [1, false], [2, true]] as const) {
        const changes = redChanges(lookouts, () => {
            g.text_left = 51;
            crew_panel_draw_duties();
            cmd_draw_ratio_row(slot);
        }, [], LOOKOUTS);
        redAt(changes, { template: G.fmt_crew_lookout, rows: red ? [0] : [], column: 0, width: 4 }); // "%4d :%3d%%"
    }
});

test("lookouts_shown_red in the table of the fleet: the second column of the rows of the first and the third ship", () => {
    redAt(redChanges(lookouts, fleet_draw_crew_list, [], LOOKOUTS), { template: G.fmt_crew_list_row, rows: [0, 2], column: 5, width: 3 }); // "%3d  %3d  ..."
});

test("lookouts_shown_red on the card of Ship Info and on the Pub's card of the crew", () => {
    for (const [slot, red] of [[0, true], [1, false], [2, true]] as const) {
        redAt(redChanges(lookouts, () => fleet_ship_info_card(slot, 15), [], LOOKOUTS), { template: G.fmt_ship_info_lookout, rows: red ? [0] : [], column: 15, width: 3 }); // "Lookout        %3d"
        redAt(redChanges(lookouts, () => ui_draw_ship_crew_card(slot), [], LOOKOUTS), { template: { message: 1398 }, rows: red ? [0] : [], column: 12, width: 3 }); // "Lookout     %3d"
    }
});

test("lookouts_shown_red in the table of Harbor > Sail", () => {
    redAt(redChanges(lookouts, harbor_depart, [], LOOKOUTS), { template: { message: 1391 }, rows: [0, 2], column: 15, width: 3 }); // "%-8s  %3d  %3d ..."
});

test("lookouts_shown_red with crew_split_rounding: the number that Crew shows", () => {
    const red = (options: readonly OptionId[]): number => redChanges(() => lookouts(true), fleet_draw_crew_list, options, LOOKOUTS).boxes.length;
    assert.equal(red([]), 2, "12 of 37 on the second ship");
    assert.equal(red(["crew_split_rounding"]), 3, "13 of 37");
});

test("lookouts_shown_red with helm_shown_red: both numbers of a row in red", () => {
    const both = redChanges(() => {
        lookouts();
        [13, 6, 7].forEach((least, type) => (ship_type_ptr(type).min_sailors = least)); // at the helm 12 of 13, 12 of 6, 18 of 7
    }, fleet_draw_crew_list, ["helm_shown_red"], LOOKOUTS);
    redAt(both, { template: G.fmt_crew_list_row, rows: [0, 2], column: 5, width: 3 }); // only the lookouts change: the first ship's helm is red in both pictures
});

// ------------------------------------------------------------ market_same_goods
/** Ship 0 has room and five kinds of goods on board: the first goods of the market and four others that it doesn't sell, or five that it doesn't sell. */
function fiveKinds(sold: boolean): { readonly goods: number; readonly others: number[] } {
    inPort();
    for (const slot of [1, 2]) {
        ship_slot_ptr(slot).status = 0;
        supply_ptr(slot).captain = ID_NONE;
    }
    g.cur_port_economy.commerce = 1000;
    ship_ptr(0).max_cargo = 500;
    const goods = goods_at(0);
    const listed = Array.from({ length: 12 }, (_, place) => goods_at(place));
    const others = Array.from({ length: GOODS_COUNT }, (_, n) => n).filter((n) => !listed.includes(n) && n !== g.cur_port_economy.specialty).slice(0, 5);
    [...(sold ? [goods] : []), ...others].slice(0, 5).forEach((kind, i) => {
        supply_ptr(0).set_cargo_goods(i, kind);
        supply_ptr(0).set_cargo_qty(i, 10);
    });
    return { goods, others };
}

test("market_same_goods: the market opens for a ship with five kinds, and it can take more of those that the market sells", () => {
    const say = (): string[] => {
        host.attach(new Player([ENTER]));
        return textsShownBy(() => assert.equal(market_buy_precheck(), 1)).map(({ text }) => text);
    };
    for (const sold of [true, false]) {
        fiveKinds(sold);
        assert.deepEqual(say(), ["Commodore, we've got too many kinds of goods. Try selling something first."], "the original");
    }
    setOption("market_same_goods", true);
    for (const sold of [true, false]) {
        fiveKinds(sold);
        assert.equal(market_buy_precheck(), 0, sold ? "some of what it sells" : "nothing of what it sells: the player can still look");
    }
    fiveKinds(true);
    ship_ptr(0).max_cargo = 50;
    assert.deepEqual(say(), ["Commodore, we don't have any more space in the hold."], "a full ship stays full");

    const bought = (option: boolean): number => {
        setOption("market_same_goods", option);
        const { goods } = fiveKinds(true);
        host.attach(new Player([ENTER, ...typed("7\r"), ESC, ESC]));
        market_buy_transaction(goods, 20);
        return supply_ptr(0).cargo_qty(0);
    };
    assert.equal(bought(false), 10, "the ship can't be chosen");
    assert.equal(bought(true), 17);
});

test("market_same_goods: other goods still don't fit on a ship with five kinds", () => {
    setOption("market_same_goods", true);
    const { others } = fiveKinds(true);
    host.attach(new Player([ENTER, ...typed("7\r"), ESC, ESC]));
    const said = textsShownBy(() => market_buy_transaction(others[4]!, 20)).map(({ text }) => text);
    assert.ok(!said.some((text) => text.startsWith("How many lots")), "the ship can't be chosen");
    assert.deepEqual(Array.from({ length: 5 }, (_, i) => supply_ptr(0).cargo_qty(i)), [10, 10, 10, 10, 10]);
});

// ------------------------------------------------------------ blackjack_sequence
const QUEEN = 11, KING = 12, ACE = 0, SUIT = 13;
/** The hero wins with these three cards (21) against the dealer's 18, or the dealer with them against his 18: how much gold the hero has afterwards, of 1000 and a bet of 100. */
function round(cards: readonly number[], dealer: boolean): number {
    g.gold = 1000;
    const [first, ...others] = cards;
    const other = 2 * SUIT + 9; // somebody's second card
    const all = dealer ? [other, first!, other, ...others] : [first!, other, ...others, other];
    host.attach(new Player([ENTER]));
    gamble_bj_settle(dealer ? 18 : 21, dealer ? 21 : 18, dealer ? 2 : 3, 100, all, 4);
    return g.gold;
}

test("blackjack_sequence: queen, king and ace of the same suit are a sequence, not with the next suit's ace", () => {
    inPort();
    const same = [QUEEN, KING, ACE], next = [QUEEN, KING, SUIT + ACE], last = [3 * SUIT + QUEEN, 3 * SUIT + KING, 3 * SUIT + ACE], sixes = [2 * SUIT + 5, 2 * SUIT + 6, 2 * SUIT + 7];
    const results = (): number[] => [same, next, last, sixes].flatMap((cards) => [round(cards, false), round(cards, true)]);
    const [wins_4, wins_2, costs_2, costs_0] = [1400, 1200, 800, 1000];
    assert.deepEqual(results(), [wins_2, costs_0, wins_4, costs_2, wins_2, costs_0, wins_4, costs_2], "the original");
    setOption("blackjack_sequence", true);
    assert.deepEqual(results(), [wins_4, costs_2, wins_2, costs_0, wins_4, costs_2, wins_4, costs_2]);
});

// ------------------------------------------------------------ pub_palette
test("pub_palette: after Recruit Crew the Pub has its colours again", () => {
    const shown = (): number[] => Array.from({ length: PALETTE_SIZE }, (_, i) => g.pal_current(i));
    const info = Array.from({ length: PALETTE_SIZE }, (_, i) => ds.rd8(G.info_palette + i));
    const recruit = (option: boolean): { readonly before: number[]; readonly after: number[] } => {
        inPort();
        for (const slot of [1, 2]) {
            ship_slot_ptr(slot).status = 0;
        }
        g.pub_enthusiasm = 100;
        host.attach(new Player([ENTER, ENTER, ...typed("?\r"), ENTER, ...typed("?\r"), ENTER, ESC]));
        pal_select_time_of_day();
        pal_fade_to_target();
        const before = shown();
        setOption("pub_palette", option);
        const said = textsShownBy(tavern_cmd_recruit_crew).map(({ text }) => text);
        assert.ok(ship_slot_ptr(0).sailors > 20, `recruited: ${said.join(" | ")}`);
        return { before, after: shown() };
    };
    const original = recruit(false);
    assert.notDeepEqual(original.before, info);
    assert.deepEqual(original.after, info);
    const fixed = recruit(true);
    assert.deepEqual(fixed.after, fixed.before);
});
