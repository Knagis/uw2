// Option `village_destination`: key 5 at sea takes a village that the hero has seen like a port; and the fix `port_destination_tiles`: a port on any of its tiles. In the live game, near
// Caracas. Without the options the destination and the arrival are compared with the original in the decomp repo (tools/port/tests/sea_destination.py and the recorded voyages).
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import { DISCOVERIES, SAVE_HEADER_SIZE, STATE_BASE } from "../src/game/gen/limits.ts";
import { type GameEvent, setGameListener } from "../src/game/machine/game_events.ts";
import { setTextShown } from "../src/game/machine/text_trace.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import type { Input } from "../src/game/shared/input_ring.ts";
import { withFleetAt } from "./at_sea.ts";
import { Player } from "./live-player.ts";
import { Enough, gameAtSea, liveGame, STREET, toSea, toStreet } from "./live-walk.ts";

const ENTER = 0x1C0D, ESC = 0x011B, FIVE = 0x4C35, DOWN = 0x5000, RIGHT = 0x4D00;
const OPTIONS: readonly OptionId[] = ["village_destination", "port_destination_tiles"];
/** When the hero is at sea. */
const AT_SEA = STREET + 12_000;
/** Above Caracas, with a village 10 tiles east and 4 south, beside the water. */
const saves = withFleetAt(gameAtSea(), 0, 1904, 586);
const VILLAGE = 41;
const TO_THE_VILLAGE = [FIVE, ...Array<number>(10).fill(RIGHT), ...Array<number>(4).fill(DOWN), ENTER];
const [ANCHORED, ASHORE, TO_DESTINATION] = [0x20, 0x18, 0x80]; // g.sea_state

afterEach(() => {
    OPTIONS.forEach((id) => setOption(id, false));
    setTextShown(undefined);
    setGameListener(undefined);
});

interface Voyage {
    readonly texts: string[];
    readonly events: GameEvent[];
    /** Where the fleet was, and the state at sea, every second after the last answer. */
    readonly after: (readonly [x: number, y: number, state: number])[];
}

/**
 * The player presses `keys` at sea. When somebody says something that one of `answers` begins with, he presses its keys. After the last answer, or after two minutes if none came,
 * he looks at the fleet for `seconds`.
 */
function sail(option: boolean | OptionId, keys: readonly number[], answers: readonly (readonly [said: string, ...keys: number[]])[], seconds = 6, file = saves): Voyage {
    const player = toSea(toStreet(new Player()), STREET + 1000);
    keys.forEach((key, i) => player.plan({ at: AT_SEA + 300 * i, input: { key } }));
    const voyage: Voyage = { texts: [], events: [], after: [] };
    let [answered, done] = [0, Infinity];
    setTextShown(({ text }) => {
        voyage.texts.push(text);
        const answer = answers[answered];
        if (answer && text.startsWith(answer[0])) {
            answer.slice(1).forEach((key, i) => player.plan({ at: player.real + 800 + 400 * i, input: { key: key as number } } satisfies { at: number; input: Input }));
            answered++;
            if (answered === answers.length) {
                done = player.real + 800 + 400 * answer.length;
            }
        }
    });
    setGameListener((event) => voyage.events.push(event));
    player.onPublish = () => {
        if (done === Infinity && player.real > AT_SEA + 120_000) {
            done = player.real;
        }
        if (player.real > done + 1000 * voyage.after.length) {
            voyage.after.push([g.hero_fleet.x, g.hero_fleet.y, g.sea_state]);
        }
        if (voyage.after.length > seconds) {
            throw new Enough();
        }
    };
    const { game } = liveGame(player, file);
    OPTIONS.forEach((id) => setOption(id, option === id || (option === true && id === "village_destination")));
    assert.throws(() => game.start(), Enough);
    return voyage;
}
const landed = ({ events }: Voyage): GameEvent[] => events.filter(({ kind }) => kind === "landed");

test("the fleet sails beside a village, the mate asks, the party visits it, and then the fleet lies at anchor", () => {
    const voyage = sail(true, TO_THE_VILLAGE, [["Shall we land at this village?", ENTER], ["Search", DOWN, DOWN, DOWN, ENTER], ["Shall we cast off?", ENTER]]);
    assert.deepEqual(landed(voyage).map((event) => ("village" in event ? event.village : undefined)), [VILLAGE]);
    const [first, ...later] = voyage.after;
    const [x, y, state] = first!;
    assert.ok(Math.abs(x - 1914) <= 2 && Math.abs(y - 590) <= 2, `beside the village: ${x}, ${y}`);
    assert.equal(state & (ANCHORED | ASHORE | TO_DESTINATION), ANCHORED);
    assert.ok(later.every(([lx, ly]) => lx === x && ly === y), "and stays there");
    assert.equal(voyage.texts.filter((text) => text.startsWith("Shall we land")).length, 1, "nobody asks again");
});

test("NO: the choice of a destination comes again, as after a port", () => {
    const voyage = sail(true, TO_THE_VILLAGE, [["Shall we land at this village?", ESC], ["Set your destination", ESC]]);
    assert.deepEqual(landed(voyage), []);
    assert.equal(voyage.texts.filter((text) => text.startsWith("Set your destination")).length, 2);
    assert.equal(voyage.after[0]![2] & ANCHORED, ANCHORED);
});

test("a party that waits there makes the fleet wait, too", () => {
    const voyage = sail(true, TO_THE_VILLAGE, [["Shall we land at this village?", ENTER], ["Search", DOWN, DOWN, DOWN, DOWN, ENTER]]);
    assert.equal(landed(voyage).length, 1);
    assert.equal(voyage.after.at(-1)![2] & (ANCHORED | ASHORE | TO_DESTINATION), ANCHORED | ASHORE);
});

test("a village that the hero hasn't seen is land, also with the option", () => {
    const unseen = Uint8Array.from(saves), SEEN = 0x40;
    unseen[SAVE_HEADER_SIZE + DISCOVERIES.base + VILLAGE * DISCOVERIES.size + 6 - STATE_BASE]! &= ~SEEN;
    const voyage = sail(true, TO_THE_VILLAGE, [], 3, unseen);
    assert.equal(voyage.texts.filter((text) => text.startsWith("Shall we land")).length, 0);
});

test("without the option the fleet sails towards the village itself, and nobody asks", () => {
    const voyage = sail(false, TO_THE_VILLAGE, [], 3);
    assert.deepEqual(landed(voyage), []);
    assert.equal(voyage.texts.filter((text) => text.startsWith("Shall we land")).length, 0);
    assert.equal(voyage.after.at(-1)![2] & TO_DESTINATION, 0, "it has stopped");
});

// ------------------------------------------------------------ port_destination_tiles
/** Caracas is below the fleet: its upper left tile 2 rows down, its lower right one 3 down and 1 right. */
const [UPPER_LEFT, LOWER_RIGHT] = [[FIVE, DOWN, DOWN, ENTER], [FIVE, DOWN, DOWN, DOWN, RIGHT, ENTER]];
const asked = ({ texts }: Voyage): number => texts.filter((text) => text.includes("we're going to stop in Caracas")).length;

test("a port is the destination on any of its four tiles with the fix, in the original only on its upper left one", () => {
    const answers = [["Commodore, we're going to stop in Caracas", ESC], ["Set your destination", ESC]] as const;
    assert.equal(asked(sail("port_destination_tiles", LOWER_RIGHT, answers)), 1);
    assert.equal(asked(sail(false, UPPER_LEFT, answers)), 1);
    const original = sail(false, LOWER_RIGHT, [], 3);
    assert.equal(asked(original), 0);
    assert.equal(original.after.at(-1)![2] & TO_DESTINATION, 0, "it has stopped");
});
