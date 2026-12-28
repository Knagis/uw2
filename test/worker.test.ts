// The game's Worker as the page uses it, with the same messages and shared memory, only in a thread of Node: what it sends to be kept, how
// another one goes on with that, what the diagnostics panel gets, and that it doesn't start for a page of another build.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { Worker } from "node:worker_threads";
import { G } from "../src/game/gen/globals.ts";
import { RAM_SIZE } from "../src/game/machine/mem.ts";
import type { SavedGame } from "../src/game/main_exe/live_game.ts";
import { AudioClock } from "../src/game/shared/audio_clock.ts";
import { thisBuild } from "../src/game/shared/build.ts";
import { FrontBuffer } from "../src/game/shared/front_buffer.ts";
import { InputRing } from "../src/game/shared/input_ring.ts";
import { Timings } from "../src/game/shared/timings.ts";
import type { FromWorker, StartMessage } from "../src/game/shared/messages.ts";
import type { MusicNow } from "../src/game/shared/music_now.ts";
import type { Report } from "../src/game/shared/report.ts";
import { readSaveFile } from "../src/game/shared/save_file.ts";
import { gameFile } from "./dos-state.ts";
import { GAME_FILES } from "../src/shell/manifest.ts";

const DOWN = 0x5000, LEFT = 0x4B00, ENTER = 0x1C0D;
/** So much faster than the original. */
const SPEED = 40;

/** One run of the game. */
class Run {
    public readonly ring = new InputRing();
    public readonly screen = new FrontBuffer();
    public readonly memory = new SharedArrayBuffer(RAM_SIZE);
    public readonly news: FromWorker[] = [];
    readonly #worker = new Worker(new URL("worker_shim.ts", import.meta.url));
    #wake = (): void => {};

    /** `build`: the page's, else this one's. */
    public constructor(from?: SavedGame, build = thisBuild()) {
        running = this;
        this.ring.setSpeed(SPEED);
        if (!from) { // as on the page, one key skips the intro
            this.ring.send({ option: "intro_one_key", value: true });
            this.ring.send({ key: ENTER });
        }
        this.#worker.on("message", (message: FromWorker) => {
            this.news.push(message);
            this.#wake();
        });
        const files = GAME_FILES.filter(({ name }) => name !== "KOUKAI2.DAT").map(({ name }) => [name, new Uint8Array(gameFile(name))] as const);
        const { port1 } = new MessageChannel();
        const start: StartMessage = {
            build, files, memory: this.memory, input: this.ring.memory, screen: this.screen.memory, timings: new Timings().memory, sound: { port: port1, clock: new AudioClock().memory }, mouse: false, from,
        };
        this.#worker.postMessage(start, [port1 as never]);
    }

    /** The next message of this kind from now on. */
    public async next<T>(pick: (message: FromWorker) => T | undefined, ms = 30_000): Promise<T> {
        const end = performance.now() + ms;
        for (let seen = this.news.length; performance.now() < end;) {
            for (; seen < this.news.length; seen++) {
                const found = pick(this.news[seen]!);
                if (found !== undefined) {
                    return found;
                }
            }
            await new Promise<void>((done) => {
                this.#wake = done;
                setTimeout(done, 100);
            });
        }
        throw new Error("the Worker hasn't sent what the test waits for");
    }

    /** The game as it is now. After that it stands still (speed 0), and is watched. */
    public async keep(): Promise<FromWorker & { keep: SavedGame }> {
        this.ring.watch(true);
        await this.stopped(); // on a busy machine it plays on for a moment
        this.ring.askToKeep();
        return this.next((message) => ("keep" in message ? message : undefined));
    }
    public report(which: (report: Report) => boolean = () => true): Promise<Report> {
        return this.next((message) => ("report" in message && which(message.report) ? message.report : undefined));
    }
    /** Stops the game (speed 0), and returns what it reports then. */
    public async stopped(): Promise<Report> {
        const next = (): Promise<Report> => {
            this.ring.setSpeed(0); // each time it answers with a report
            return this.report();
        };
        for (let before = await next(); ;) {
            const now = await next();
            if (now.irq0 === before.irq0) {
                return now;
            }
            before = now;
        }
    }
    /** What the page knows about the music. */
    public get music(): MusicNow | undefined {
        return this.news.flatMap((message) => ("music" in message ? [message.music] : [])).at(-1);
    }
    public word(address: number, dgroup: number): number {
        return new DataView(this.memory, dgroup << 4, 0x10000).getUint16(address, true);
    }
    public stop(): Promise<number> {
        return this.#worker.terminate();
    }
}

let running: Run | undefined;
afterEach(() => running?.stop());

/** Waits as long as so many milliseconds are for the game. */
const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms / SPEED));

test("the Worker makes a save file, hands over the running game, and another Worker goes on with it", { timeout: 180_000 }, async () => {
    const first = new Run();
    first.ring.watch(true);
    const titleMenu = first.report(({ focus }) => focus?.item === 0);
    const saveFile = await first.next((message) => ("saveFile" in message ? message.saveFile : undefined));
    assert.deepEqual(readSaveFile(saveFile), [], "there was none, so the game has made one");

    await titleMenu;
    assert.equal(first.music?.song, 18, "the title menu's music");
    first.ring.send({ key: DOWN });
    await first.report(({ focus }) => focus?.item === 1);
    first.ring.watch(false);
    const inTown = (): boolean => first.news.some((message) => "keep" in message); // only there it can be kept
    for (let i = 0; i < 200 && !inTown(); i++) { // the game throws away keys that come too early; in the streets, Enter does nothing
        await wait(1500);
        first.ring.send({ key: ENTER });
    }
    assert.ok(inTown());
    for (let i = 0; i < 4; i++) {
        first.ring.send({ key: LEFT });
        await wait(300);
    }
    const { keep, place } = await first.keep() as Extract<FromWorker, { keep: SavedGame }>;
    assert.deepEqual(place, { hero: "Joao Franco", port: "Lisbon", date: "May 17, 1522" });
    const dgroup = keep.snapshot.parts.dosMemory.start - 0x1000;
    const column = (run: Run): number => run.word(G.town_view_x, dgroup) + run.word(G.town_player_x, dgroup);
    const { irq0: keptAt } = await first.stopped();

    const second = new Run(keep);
    second.ring.setSpeed(0); // it stands still as soon as it has come to the same moment
    second.ring.watch(true);
    const stands = await second.stopped();
    assert.ok(second.news.every((message) => !("end" in message)));
    first.ring.step(stands.irq0 - keptAt); // that's at the next timer interrupt
    assert.equal((await first.report(({ irq0 }) => irq0 !== keptAt)).irq0, stands.irq0);
    assert.equal(column(second), column(first));
    assert.deepEqual([second.music?.song, second.music?.repeats], [11, true], "the music of Lisbon goes on");
    assert.deepEqual([first.music?.song, first.music?.repeats], [11, true]);
    assert.equal(Buffer.compare(second.screen.take()!.pixels, first.screen.take()!.pixels), 0, "the same picture");
    await first.stop();
    assert.ok(second.news.every((message) => !("saveFile" in message)));

    // the diagnostics panel: single steps, and back
    assert.equal(stands.dgroup, dgroup);
    second.ring.step(1);
    assert.equal((await second.report(({ irq0: at }) => at !== stands.irq0)).irq0, stands.irq0 + 1); // the one before can come twice
    // and to the next picture of the town. Reports come on the way there too, and on a busy machine the first half of the picture on its own
    const before = second.news.length;
    const townDrawn = (): boolean => second.news.slice(before).some((message) =>
        "report" in message && message.report.drawn.some(({ what: { op } }) => op.kind === "tile"));
    for (let at = stands.irq0 + 1, nextKey = at; !townDrawn();) {
        assert.ok(at < stands.irq0 + 10 * 291, "the town is drawn again");
        if (at >= nextKey) {
            second.ring.send({ key: ENTER }); // if the hero has bumped into somebody who talks to him now, else it does nothing
            nextKey += 291;
        }
        second.ring.step(291, true);
        ({ irq0: at } = await second.report(({ irq0 }) => irq0 > at));
    }
    second.ring.setSpeed(SPEED);
    await second.report(({ canGoBack }) => canGoBack > 16);
    const { irq0 } = await second.stopped(); // else it plays on while the messages are on their way, and far on a busy machine
    second.ring.goBack(5);
    const back = await second.report((report) => report.irq0 < irq0 - 4 * 291); // the kept moments are a second apart, more on a busy machine
    assert.ok(back.irq0 > irq0 - 12 * 291, `from ${irq0} to ${back.irq0}`);
    second.ring.setSpeed(SPEED);
    second.ring.watch(false);
    await wait(2000);
    const count = second.news.length;
    await wait(4000);
    assert.ok(second.news.slice(count).every((message) => !("report" in message)));
});

test("a Worker of another build than the page doesn't start, and says so in a way that also older pages understand (status.md L8)", { timeout: 60_000 }, async () => {
    const run = new Run(undefined, "a build from yesterday");
    const refusal = await run.next((message) => ("end" in message ? message : undefined));
    assert.deepEqual(refusal, { otherBuild: thisBuild(), end: { why: "fatal", message: "The page has been updated meanwhile. Load it again (F5)" } });
    run.ring.watch(true); // a running game would answer with reports
    run.ring.send({ key: ENTER });
    await new Promise((done) => setTimeout(done, 1000));
    assert.equal(run.news.length, 1);
    assert.equal(new Uint8Array(run.memory).some((byte) => byte !== 0), false, "it hasn't touched the PC's memory");
});
