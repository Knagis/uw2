// Option name_keys_move: the arrows move over the name keyboard, Enter presses the key under the cursor after them, and the page's gamepad sends Backspace for X
// there. With the option off name_entry is compared with the original elsewhere; here it is checked that it stays so.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { G, g } from "../src/game/gen/globals.ts";
import { host } from "../src/game/machine/host.ts";
import { ds } from "../src/game/machine/mem.ts";
import { person_ptr, ship_ptr } from "../src/game/main_exe/core/tables.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { Named, name_entry } from "../src/game/main_exe/ui/name_entry.ts";
import { startGame } from "./game-state.ts";
import { giveShip, visit } from "./in_town.ts";
import { Player } from "./live-player.ts";
import { Enough, liveGame } from "./live-walk.ts";
import { Typist } from "./typist.ts";

const [UP, DOWN, LEFT, RIGHT, ENTER, ESC, BACKSPACE, F1] = [0x4800, 0x5000, 0x4B00, 0x4D00, 0x1C0D, 0x011B, 0x0E08, 0x3B00] as const;
/** Keys of the real keyboard that type. */
const TYPED: Readonly<Record<string, number>> = { a: 0x1E61, b: 0x3062, c: 0x2E63, k: 0x256B, x: 0x2D78 };
const typing = (text: string): number[] => [...text].map((c) => TYPED[c]!);
const times = (n: number, key: number): number[] => Array<number>(n).fill(key);
/** The game tells the page before each key that the name keyboard waits, and afterwards that it doesn't. */
const toldFor = (keys: readonly number[]): boolean[] => [...keys.map(() => true), false];

/** Somebody at the keyboard, and what the game has told the page about the name keyboard. */
class NameTypist extends Typist {
    public readonly told: boolean[] = [];
    public typesName(on: boolean): void {
        this.told.push(on);
    }
}

/** What becomes of a name of at most 8 letters with these keys: name_entry's answer, the name, and what the page was told. */
function named(keys: readonly number[], on: boolean): { answer: number; name: string; told: boolean[] } {
    startGame();
    setOption("name_keys_move", on);
    const typist = new NameTypist(keys);
    host.attach(typist);
    const buf = G.name_entry_buf + 20;
    ds.wr8(buf, 0);
    const answer = name_entry(8, buf);
    const bytes = ds.readCopy(buf, 9);
    const name = String.fromCharCode(...bytes.slice(0, bytes.indexOf(0)));
    return { answer, name, told: typist.told };
}

afterEach(() => setOption("name_keys_move", false));

test("the arrows move over the keys, and Enter presses the one under the cursor; after a typed letter Enter finishes the name", () => {
    const keys = [
        DOWN, ENTER, // from Esc down to 1
        RIGHT, ENTER, // 2
        DOWN, ENTER, // E, in the same column
        LEFT, LEFT, LEFT, ENTER, // D, C, and round to N at the end of the row
        ...typing("x"), ENTER, // typed: Enter finishes again
    ];
    assert.deepEqual(named(keys, true), { answer: Named.done, name: "12ENx", told: toldFor(keys) });
});

test("Up and Down go round through all rows and keep their column: through the top row, whose keys are three letters wide, and the last one, which has two", () => {
    const keys = [
        UP, ENTER, // from Esc (over the second column) up and round to z, the nearest key in the last row
        UP, ENTER, // n, in the second column
        ...times(10, RIGHT), ENTER, // x, the last column
        DOWN, ENTER, // z, the nearest
        DOWN, ENTER, // round to the top: Space is over the last three columns
        DOWN, ENTER, // B, in the last column again
        UP, LEFT, ENTER, // Del takes B away
        LEFT, ENTER, // the key Enter: done
    ];
    assert.deepEqual(named(keys, true), { answer: Named.done, name: "znxz ", told: toldFor(keys) });
});

test("the keys Esc and Enter of the top row, reached with the arrows; Enter before any arrow is the original's", () => {
    assert.equal(named([LEFT, LEFT, LEFT, LEFT, ENTER], true).answer, Named.esc, "Left goes round to Space, then Del, Enter, Esc");
    assert.deepEqual(named([ENTER], true), { answer: Named.empty, name: "", told: [true, false] }, "without a name the old one stays");
    assert.equal(named([...typing("ab"), DOWN, ENTER, ...typing("c"), RIGHT, ENTER, ...typing("x"), ENTER], true).name, "abncdx",
        "from b's key down to n; typed c ends that, and Right goes on from c's key");
});

test("the real keyboard does what it always did: letters, Backspace, Esc; F1 nothing", () => {
    for (const on of [false, true]) {
        assert.deepEqual(named([...typing("ab"), BACKSPACE, F1, ...typing("c"), ENTER], on).name, "ac", `option ${on ? "on" : "off"}`);
        assert.equal(named([...typing("ab"), ESC], on).answer, Named.esc);
    }
});

test("without the option the arrows do nothing, and the page hears nothing of the name keyboard", () => {
    assert.deepEqual(named([DOWN, RIGHT, ENTER], false), { answer: Named.empty, name: "", told: [false, false, false, false] });
    assert.deepEqual(named([...typing("k"), UP, ENTER], false), { answer: Named.done, name: "k", told: [false, false, false, false] });
});

// ------------------------------------------------------------ in the running game, as the page sends the keys
/** A name in the game's memory. */
const text_at = (address: number): string => {
    const bytes = ds.readCopy(address, 20);
    return String.fromCharCode(...bytes.slice(0, bytes.indexOf(0)));
};
/** The arrows type "Nao" from the key Esc, and go to the key Enter to finish. */
const NAO = [DOWN, DOWN, LEFT, LEFT, ENTER, DOWN, DOWN, RIGHT, ENTER, DOWN, RIGHT, RIGHT, ENTER, RIGHT, DOWN, DOWN, ENTER];

test("New Game: the hero's first name with the arrows, the last name left as it was with Enter", () => {
    const player = new Player();
    player.plan({ at: 2000, input: { key: DOWN } }); // New Game
    setOption("name_keys_move", true);
    const { game } = liveGame(player);
    let names = 0, typing = false, enter = 2500;
    const found: string[] = [];
    player.onPublish = () => {
        assert.ok(player.real < 60_000, `${names} names so far`);
        if (names === 0 && !typing && player.real >= enter) { // the first hero, YES to a new name
            player.plan({ at: player.real, input: { key: ENTER } });
            enter += 1500;
        }
        if (player.isTypingName === typing) {
            return;
        }
        typing = player.isTypingName;
        if (typing) {
            (++names === 1 ? NAO : [ENTER]).forEach((key, i) => player.plan({ at: player.real + 500 + 300 * i, input: { key } }));
        } else {
            const hero = person_ptr(g.hero_id);
            found.push(text_at(names === 1 ? hero.given_name : hero.family_name));
            if (names === 2) {
                throw new Enough();
            }
        }
    };
    assert.throws(() => game.start(), Enough);
    assert.deepEqual(found, ["Nao", "Franco"]);
});

test("Shipyard > Remodel > Rename with the arrows", () => {
    const { seen } = visit(Building.shipyard, [["Invest", DOWN, DOWN, DOWN, DOWN, ENTER], ["Rename", DOWN, DOWN, DOWN, ENTER], ["Lisboa", ENTER], ["Ship name?", ...NAO]], {
        setup: giveShip,
        look: () => text_at(ship_ptr(0).name),
        options: ["name_keys_move"],
    });
    assert.equal(seen, "Nao");
});
