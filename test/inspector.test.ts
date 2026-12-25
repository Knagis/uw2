// The diagnostics panel (src/inspector/) and the Worker's side of it, as far as they work without a browser.
import assert from "node:assert/strict";
import { test } from "node:test";
import { G, g } from "../src/game/gen/globals.ts";
import { GLOBALS, LAYOUTS } from "../src/game/gen/layout.ts";
import { PERSONS, PORTS } from "../src/game/gen/limits.ts";
import { VIEWS } from "../src/game/gen/types.ts";
import type { DrawOp } from "../src/game/machine/gfx_trace.ts";
import { gfxTrace } from "../src/game/machine/gfx_trace.ts";
import { gameEvent } from "../src/game/machine/game_events.ts";
import { textShown } from "../src/game/machine/text_trace.ts";
import { AudioLink } from "../src/game/shared/audio_link.ts";
import { AudioClock } from "../src/game/shared/audio_clock.ts";
import { InputRing } from "../src/game/shared/input_ring.ts";
import type { Drawn, Report, Stamped } from "../src/game/shared/report.ts";
import { GoBack, Inspected } from "../src/game/worker/inspected.ts";
import { describeAll, describeDrawn, describeOp, DrawnList } from "../src/inspector/drawn.ts";
import { findGlobals, globalsIn, nameOf, placeName, recordLines, sizeOf, TABLES, valueText } from "../src/inspector/records.ts";
import { Player } from "./live-player.ts";
import { liveGame, playUntil, STREET, toStreet } from "./live-walk.ts";

const LEFT = 0x4B00;
const field = (name: string) => GLOBALS.find((one) => one.name === name)!;

test("the layout as data says the same as the classes", () => {
    for (const [name, { size, fields }] of Object.entries(LAYOUTS)) {
        assert.equal(size, (VIEWS[name] as unknown as { size: number }).size, name);
        assert.ok(fields.every((one) => one.at + sizeOf(one) <= size), name);
    }
    assert.deepEqual(GLOBALS.map(({ name, at }) => [name, at]), Object.entries(G));
});

test("names for addresses, and addresses for names", () => {
    const loyalty = LAYOUTS.Person!.fields.find(({ name }) => name === "loyalty")!;
    assert.equal(placeName(PERSONS.base + 3 * PERSONS.size + loyalty.at), "persons[3].loyalty");
    assert.equal(placeName(G.gold), "gold");
    assert.equal(placeName(G.gold + 1), "gold+1");
    assert.equal(placeName(field("fleets").at + LAYOUTS.Fleet!.size + LAYOUTS.Fleet!.fields.find(({ name }) => name === "ships")!.at + 9 + 2), "fleets[1].ships[1].durability");
    assert.match(placeName(0x0002), /^DS:0002$/);
    assert.ok(globalsIn(G.gold - 1, G.gold + 1).some(({ name }) => name === "gold"));
    assert.equal(findGlobals("cur port")[0]!.name, "cur_port");
    assert.deepEqual(TABLES.slice(0, 5).map(({ field: { name } }) => name), ["ports", "port_economy", "persons", "ships", "fleets"]);
});

/** Someone in the streets of Lisbon who opens the panel shortly before he comes there. */
function watched(player = toStreet(new Player())) {
    const made = liveGame(player);
    const ring = new InputRing();
    const audio = new AudioLink(new MessageChannel().port1, new AudioClock().memory);
    const reports: Report[] = [];
    const inspected = new Inspected({ ring, live: made.live, game: made.game, driver: made.driver, audio }, (report) => reports.push(structuredClone(report)));
    player.onPublish = () => {
        ring.watch(player.real > STREET - 2500);
        inspected.look();
    };
    /** Closes the panel. */
    const close = (): void => {
        ring.watch(false);
        inspected.look();
    };
    return { ...made, ring, audio, reports, close };
}

test("closed, nobody listens; open, the panel gets what is drawn, said and played, and shows the memory in words", () => {
    const { player, game, live, ring, audio, reports, close } = watched();
    playUntil(game, () => game.start(), () => {
        assert.equal(ring.watched, gfxTrace !== undefined && textShown !== undefined && gameEvent !== undefined);
        return player.real > STREET + 3000;
    });
    const last = reports.at(-1)!;
    assert.ok(live.irq0 - last.irq0 < 50 && last.reads > 0 && last.canGoBack > 1);
    assert.equal(last.song, 11);
    assert.ok(reports.some(({ driver }) => driver.channels.some(({ keyOn }) => keyOn)));
    assert.deepEqual(reports.flatMap(({ events }) => events.map(({ what }) => what.kind)), ["newGame", "portEntered"]);
    audio.event(7, { type: "repeat", on: true }); // this driver has no listener, so we tell it
    player.onPublish!();
    assert.deepEqual(reports.at(-1)!.sounds, [{ at: 7, what: { type: "repeat", on: true } }]);
    const lisbon = reports.flatMap(({ texts }) => texts).findLast(({ what }) => what.text === "Lisbon")!;
    assert.deepEqual(lisbon.what.source, { kind: "literal", address: G.fmt_port_name });

    const list = new DrawnList();
    reports.forEach(({ drawn }) => list.add(drawn));
    const letter = list.at(lisbon.what.x + 3, lisbon.what.y + 3, 10)[0]!.what;
    assert.match(describeOp(letter.op), /^character "L"/);
    assert.match(describeDrawn(letter), /^"Lisbon", fmt_port_name with "Lisbon" \(name of port 0\)/);
    const line = describeAll(list.newest(1000)).find(({ from }) => from.startsWith('"Lisbon"'))!;
    assert.deepEqual([line.what, line.area], ["text", { x: lisbon.what.x, y: lisbon.what.y, w: 48, h: 16 }]);
    const hero = list.newest(20, ({ what: { context } }) => context?.person === 0)[0]!.what;
    assert.match(describeDrawn(hero), /CHAR\.LZW entry 0 .*person 0 Joao Franco/);

    assert.equal(nameOf("PortId", g.cur_port), "Lisbon");
    assert.equal(valueText(field("cur_port"), G.cur_port), "0 Lisbon");
    assert.equal(valueText(field("hero"), G.hero), "→ persons[0]");
    assert.deepEqual(recordLines("Port", PORTS.base).map(({ name, value }) => `${name} ${value}`), ["x 120", "y 358", 'name "Lisbon"', "flags 0x50"]);

    close();
    assert.ok(!gfxTrace && !textShown && !gameEvent);
});

test("back by some seconds, and then something else", () => {
    const { player, game, live, ring, reports, close } = watched();
    const column = (): number => g.town_view_x + g.town_player_x;
    for (let at = STREET + 3000; at < STREET + 5000; at += 300) {
        player.plan({ at, input: { key: LEFT } });
    }
    let before = 0, asked = 0;
    const wait = (until: number) => () => {
        before ||= column();
        if (player.real > until && asked === 0) {
            asked = live.irq0;
            ring.goBack(4);
        }
        return false;
    };
    let back: GoBack | undefined;
    try {
        playUntil(game, () => game.start(), wait(STREET + 5500));
    } catch (e) {
        assert.ok(e instanceof GoBack, String(e));
        back = e;
    }
    const walked = before - column();
    assert.ok(walked >= 5, `he has only walked ${walked} steps`);
    const seconds = (asked - back!.to.device.clock.irq0) / 291.3;
    assert.ok(seconds >= 4 && seconds < 5.2, `${seconds} s`);

    const from = player.real, count = reports.length;
    playUntil(game, () => game.goBack(back!.to), () => player.real > from + 1500);
    assert.equal(column(), before, "he hasn't walked yet, and the old keys are forgotten");
    assert.ok(reports[count]!.irq0 < asked, "the reports say so too");
    assert.ok(reports.at(-1)!.canGoBack < 5);
    close();
});

test("only the last operation counts for each place, and those after a moment can be forgotten", () => {
    const fill = (at: number, x: number, color: number, w = 8): Stamped<Drawn> => {
        const op: DrawOp = { kind: "fill", x, y: 40, w, h: 8, color, planes: 15 };
        return { at, what: { op, source: undefined, text: undefined, context: undefined } };
    };
    const list = new DrawnList();
    list.add([fill(1, 0, 1), fill(2, 8, 2), fill(3, 0, 3), fill(4, 0, 4, 16)]);
    const colors = (): string[] => list.newest(9).map(({ what }) => describeOp(what.op));
    assert.deepEqual(colors(), ["area in colour 4", "area in colour 3", "area in colour 2"]);
    assert.deepEqual(list.at(9, 41, 9).map(({ at }) => at), [4, 2]);
    list.forget(3);
    assert.deepEqual(colors(), ["area in colour 3", "area in colour 2"]);
    for (let i = 0; i < 5000; i++) {
        list.add([fill(i, i, 1)]);
    }
    assert.equal(list.size, 4000);
});
