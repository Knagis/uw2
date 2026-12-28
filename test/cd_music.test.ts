// The CD soundtrack: what the Worker says about the music (shared/music_now.ts), and what the page plays then (audio/cd_music.ts), with made-up players.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { TRACKS } from "../scripts/music.ts";
import { CdMusic, type CdPlayer, hasCdMusic } from "../src/audio/cd_music.ts";
import { type AudioParts, CdPlayers } from "../src/audio/cd_players.ts";
import { CD_SONGS, type CdSong, FIRST_TRACK, levelOf, TRACKS_USED } from "../src/audio/cd_songs.ts";
import { Fmdrv } from "../src/game/machine/fmdrv/driver.ts";
import { type SongId, SONGS } from "../src/game/machine/fmdrv/sounds.ts";
import { ram, RAM_SIZE } from "../src/game/machine/mem.ts";
import { loadMainResources } from "../src/game/main_exe/load.ts";
import { type MusicNow, MusicWatch, SILENCE } from "../src/game/shared/music_now.ts";

const file = (name: string): Uint8Array => readFileSync(resolve(import.meta.dirname, "../game", name));
const BANK = 0x7000, SECOND = 291.3; // timer interrupts
ram.attach(new ArrayBuffer(RAM_SIZE));
loadMainResources(file("MAIN.EXE"));
ram.write(BANK << 4, file("D2.MML"));

// ------------------------------------------------------------ what the driver does
function watched(): { driver: Fmdrv; watch: MusicWatch; play: (seconds: number) => void } {
    const watch: MusicWatch = new MusicWatch(() => driver.save());
    const driver = new Fmdrv({ write: () => {}, event: (_, event) => watch.event(event), restore: () => watch.restored() });
    driver.call(0x0000, 0, 0, BANK);
    watch.take();
    const play = (seconds: number): void => {
        for (let i = 0; i < seconds * SECOND; i++) {
            driver.irq0();
        }
    };
    return { driver, watch, play };
}

test("a song begins, repeats, fades and is over; and nothing is said twice", () => {
    const { driver, watch, play } = watched();
    assert.equal(watch.take(), undefined);
    driver.call(0x0100 | 3, 0, 0);
    driver.call(0x0401, 0, 0);
    const song = watch.take()!;
    assert.deepEqual([song.repeats, song.fades], [true, undefined]);
    assert.ok(song.song !== undefined && song.song in SONGS);
    play(2);
    assert.equal(watch.take(), undefined);
    driver.call(0x0200 | 0x14, 0, 0);
    const fading = watch.take()!;
    assert.deepEqual({ ...fading, fades: undefined }, song, "the same song");
    let seconds = 0;
    let over: MusicNow | undefined;
    while (!over && seconds < 10) {
        play(0.05);
        seconds += 0.05;
        over = watch.take();
    }
    assert.deepEqual([over!.begun, over!.song], [song.begun, undefined]);
    assert.ok(Math.abs(seconds - fading.fades!) < 0.1, `it said ${fading.fades} s, and it took ${seconds} s`);
});

test("another song, or the same again, counts as one more", () => {
    const { driver, watch } = watched();
    const begun = [3, 3, 5].map((song) => {
        driver.call(0x0100 | song, 0, 0);
        return watch.take()!;
    });
    assert.deepEqual(begun.map((now) => now.begun - begun[0]!.begun), [0, 1, 2]);
    assert.equal(begun[0]!.song, begun[1]!.song);
    assert.notEqual(begun[1]!.song, begun[2]!.song);
});

test("a game that goes on from a kept moment says anew what plays, also in the middle of a fade", () => {
    const { driver, watch, play } = watched();
    driver.call(0x0100 | 3, 0, 0);
    driver.call(0x0401, 0, 0);
    const song = watch.take()!;
    const inSong = driver.save();
    driver.call(0x0200 | 0x78, 0, 0);
    const whole = watch.take()!.fades!;
    play(whole / 2);
    const inFade = driver.save();
    play(whole);
    assert.equal(watch.take()!.song, undefined);
    driver.restore(inSong);
    assert.deepEqual(watch.take(), { ...song, begun: song.begun + 1 });
    driver.restore(inFade);
    const { fades, ...rest } = watch.take()!;
    assert.deepEqual(rest, { begun: song.begun + 2, song: song.song, repeats: true });
    assert.ok(Math.abs(fades! - whole / 2) < 0.2, `${fades} of ${whole} s are left`);
});

test("a song that is announced plays for the page already, and goes on when the driver begins it", () => {
    const { driver, watch, play } = watched();
    driver.call(0x0100 | 3, 0, 0);
    driver.call(0x0401, 0, 0);
    const { song } = watch.take()!;
    driver.call(0x0200, 0, 0);
    const { begun } = watch.take()!;
    watch.comes(song!);
    const ahead = watch.take()!;
    assert.deepEqual(ahead, { begun: begun + 1, song, repeats: true, fades: undefined });
    play(17);
    assert.equal(watch.take(), undefined);
    driver.call(0x0100 | 3, 0, 0);
    driver.call(0x0401, 0, 0);
    assert.deepEqual(watch.take() ?? ahead, ahead, "the same one");
    play(1);
    driver.call(0x0100 | 3, 0, 0);
    assert.equal(watch.take()!.begun, begun + 2, "from its start again, that is a new one");

    // the player skips the logos: it fades, and then the title menu has its own
    driver.call(0x0200, 0, 0);
    watch.comes(song!);
    watch.take();
    driver.call(0x0200 | 0x14, 0, 0);
    const { fades, ...rest } = watch.take()!;
    assert.deepEqual(rest, { begun: begun + 3, song, repeats: true });
    assert.ok(fades! > 1 && fades! < 2, `in ${fades} s`);
    driver.call(0x0100 | 5, 0, 0);
    const next = watch.take()!;
    assert.deepEqual([next.begun, next.song !== song, next.fades], [begun + 4, true, undefined]);
});

// ------------------------------------------------------------ Safari
type Audio = ReturnType<AudioParts["newAudio"]>;
type Context = ReturnType<AudioParts["newContext"]>;

/** An element and a context as on an iPhone, as far as cd_players.ts needs them. */
function phone(): { parts: AudioParts; elements: { src: string; loads: number; volume: number }[]; gains: number[]; state: () => string; stop: () => void } {
    const elements: { src: string; loads: number; volume: number }[] = [], gains: number[] = [];
    let state = "suspended";
    const newAudio = (): Audio => {
        const element = { src: "", loads: 0, paused: true, load: () => void element.loads++, play: () => Promise.resolve(), pause: () => {}, get volume() { return 1; }, set volume(_: number) {} };
        elements.push(element);
        return element as unknown as Audio;
    };
    const node = { connect: (next: unknown) => next };
    const context = {
        currentTime: 0, destination: node, get state() { return state; },
        resume: () => Promise.resolve(void (state = "running")),
        createMediaElementSource: () => node,
        createGain: () => ({ ...node, gain: { setTargetAtTime: (to: number) => gains.push(to) } }),
    };
    return { parts: { newAudio, newContext: () => context as unknown as Context }, elements, gains, state: () => state, stop: () => (state = "interrupted") };
}

test("on an iPhone the volume is that of a gain, and the players were loaded in the middle of a tap", () => {
    const { parts, elements, gains, state, stop } = phone();
    const players = new CdPlayers("music/", TRACKS_USED, parts);
    players.touched();
    players.touched();
    assert.deepEqual([elements.length, elements.every(({ loads, src }) => loads === 1 && src === "")], [TRACKS_USED, true]);
    const player = players.newPlayer("06.mp3");
    assert.equal(elements.length, TRACKS_USED, "one of them");
    assert.deepEqual(elements.map(({ src }) => src).filter((src) => src !== ""), ["music/06.mp3"]);
    player.volume = 0.25;
    player.volume = 0.25;
    assert.deepEqual([player.volume, gains], [0.25, [0.25]]);
    stop();
    void player.play();
    assert.equal(state(), "running", "after a phone call");
    stop();
    players.touched();
    assert.equal(state(), "running");
});

test("where a player has a volume of its own, it is used as it is", () => {
    const element = { src: "", volume: 1, load: () => {} };
    const players = new CdPlayers("music/", 1, { newAudio: () => element as Audio, newContext: () => assert.fail("not needed") });
    assert.equal(players.newPlayer("06.mp3"), element);
    assert.deepEqual([element.src, element.volume], ["music/06.mp3", 1]);
});

// ------------------------------------------------------------ what the page plays
class Player implements CdPlayer {
    public readonly file: string;
    public paused = true;
    public ended = false;
    public currentTime = 0;
    public loop = false;
    public volume = 1;
    public readonly error = null;
    public onerror: CdPlayer["onerror"] = null;
    /** What play() answers. */
    public refuses: Error | undefined;

    public constructor(name: string) {
        this.file = name;
    }

    public play(): Promise<void> {
        if (this.refuses) {
            return Promise.reject(this.refuses);
        }
        this.paused = this.ended = false;
        return Promise.resolve();
    }

    public pause(): void {
        this.paused = true;
    }
}

class Page {
    public readonly players: Player[] = [];
    public readonly failures: unknown[] = [];
    public readonly cd = new CdMusic((name) => {
        const player = new Player(name);
        player.refuses = this.refuses;
        this.players.push(player);
        return player;
    }, (why) => this.failures.push(why));
    public refuses: Error | undefined;
    #now = SILENCE;
    #time = 0;

    public constructor(on = true) {
        this.cd.setSpeed(1);
        this.cd.setOn(on);
        this.cd.frame(0);
    }

    public begin(song: SongId, repeats = true): void {
        this.say({ begun: this.#now.begun + 1, song, repeats, fades: undefined });
    }

    public say(now: Partial<MusicNow>): void {
        this.#now = { ...this.#now, ...now };
        this.cd.follow(this.#now);
    }

    /** So many seconds pass for the browser. */
    public wait(seconds: number): void {
        for (const end = this.#time + seconds; this.#time < end - 1e-9;) {
            this.#time += 1 / 64;
            for (const player of this.players.filter(({ paused }) => !paused)) {
                player.currentTime += 1 / 64;
            }
            this.cd.frame(this.#time * 1000);
        }
    }

    public get heard(): string[] {
        return this.players.filter(({ paused }) => !paused).map((player) => player.file);
    }
}

const EUROPE = 11, PUB = 20, BATTLE = 14, WON = 12, INTRO = 21, STORY_ENDS = 19, EPILOGUE = 22;
const near = (is: number, should: number, what: string): void => assert.ok(Math.abs(is - should) < 0.02 * Math.max(should, 0.05), `${what}: ${is}, not ${should}`);

test("every song has a track of the soundtrack or none, and all of them are quieter than their files", () => {
    assert.deepEqual(Object.keys(CD_SONGS).sort(), Object.keys(SONGS).sort());
    const names = TRACKS.map(({ name }) => name), used = Object.values(CD_SONGS).filter((song): song is CdSong => song !== undefined);
    assert.deepEqual(used.filter((song) => !names.includes(song.file)), []);
    assert.ok(names.includes(FIRST_TRACK) && CD_SONGS[INTRO]!.file === FIRST_TRACK);
    assert.ok(used.every((song) => levelOf(song) > 0.05 && levelOf(song) < 0.5));
});

test("in ports a track goes on where it was, in a battle it begins at its start", () => {
    const page = new Page();
    page.begin(EUROPE);
    page.wait(20);
    page.begin(PUB);
    assert.deepEqual(page.heard, [CD_SONGS[PUB]!.file]);
    page.wait(5);
    page.begin(EUROPE);
    assert.deepEqual(page.heard, [CD_SONGS[EUROPE]!.file]);
    near(page.cd.playing!.at, 20, "where it was");
    assert.equal(page.cd.playing!.volume, 0, "it comes in softly");
    page.wait(1);
    near(page.cd.playing!.volume, levelOf(CD_SONGS[EUROPE]!), "its loudness");
    page.begin(BATTLE);
    near(page.cd.playing!.volume, levelOf(CD_SONGS[BATTLE]!), "from the start at once");
    page.wait(30);
    page.begin(EUROPE);
    page.begin(BATTLE);
    assert.equal(page.cd.playing!.at, 0);
    assert.equal(page.players.length, 3, "one player for each track");
});

test("a song without a track is silent, and so is the time after a song", () => {
    const page = new Page();
    page.begin(BATTLE);
    page.wait(3);
    page.begin(WON, false);
    assert.deepEqual([page.heard, page.cd.playing], [[], undefined]);
    page.begin(EUROPE);
    page.wait(3);
    page.say({ song: undefined });
    page.wait(0.1);
    assert.deepEqual(page.heard, [], "the game has stopped it");
});

test("a track begins again at its end only if the song does; when the song has ended, it goes out slowly", () => {
    const page = new Page();
    page.begin(STORY_ENDS);
    assert.equal(page.players[0]!.loop, true);
    page.wait(40);
    page.begin(EPILOGUE, false);
    assert.deepEqual([page.players.length, page.players[0]!.loop, page.cd.playing!.at], [1, false, 0], "the same track from its start");
    page.wait(10);
    page.say({ song: undefined });
    page.wait(1);
    const level = levelOf(CD_SONGS[EPILOGUE]!);
    assert.ok(page.heard.length === 1 && page.cd.playing!.volume < 0.5 * level && page.cd.playing!.volume > 0);
    page.wait(1.1);
    assert.deepEqual(page.heard, []);
    page.players[0]!.ended = true; // the track has come to its end before the song
    page.begin(EPILOGUE, false);
    page.players[0]!.ended = true;
    page.players[0]!.paused = true;
    page.cd.wake();
    assert.deepEqual(page.heard, [], "a click doesn't begin it again");
});

test("it fades with the game's song, faster if the game hurries", () => {
    for (const speed of [1, 4]) {
        const page = new Page();
        page.begin(EUROPE);
        page.wait(1);
        page.cd.setSpeed(speed);
        page.say({ fades: 4 });
        const levels = [1, 2, 3].map(() => {
            page.wait(1 / speed);
            return page.cd.playing!.volume;
        });
        const [first, second, third] = levels as [number, number, number], level = levelOf(CD_SONGS[EUROPE]!);
        assert.ok(level > first && first > second && second > third && third > 0, levels.join(" "));
        page.wait(1.1 / speed);
        assert.equal(page.cd.playing!.volume, 0);
        page.say({ song: undefined, fades: undefined });
        page.wait(0.05);
        assert.deepEqual(page.heard, []);
        page.begin(EUROPE);
        page.wait(1);
        near(page.cd.playing!.volume, level, "the next time as loud as before");
    }
});

test("it waits while the game stands still, and until the browser allows sound", async () => {
    const page = new Page();
    page.refuses = Object.assign(new Error("no click yet"), { name: "NotAllowedError" });
    page.begin(INTRO);
    await Promise.resolve();
    assert.deepEqual([page.heard, page.failures], [[], []]);
    page.players[0]!.refuses = undefined;
    page.cd.wake();
    assert.deepEqual(page.heard, [FIRST_TRACK]);
    page.wait(7);
    page.cd.setSpeed(0);
    assert.deepEqual(page.heard, []);
    page.cd.wake();
    assert.deepEqual(page.heard, [], "a key doesn't change that");
    page.cd.setSpeed(2);
    assert.deepEqual(page.heard, [FIRST_TRACK]);
    near(page.cd.playing!.at, 7, "where it was");
});

test("the player can switch in the middle of a song, and change the volume", () => {
    const page = new Page(false);
    page.begin(EUROPE);
    assert.deepEqual([page.players.length, page.cd.isOn], [0, false], "no track is loaded");
    page.cd.setOn(true);
    page.wait(3);
    assert.deepEqual(page.heard, [CD_SONGS[EUROPE]!.file]);
    page.cd.setVolume(0.25);
    near(page.cd.playing!.volume, 0.25 * levelOf(CD_SONGS[EUROPE]!), "a quarter");
    page.cd.setOn(false);
    assert.deepEqual(page.heard, []);
});

test("a track that can't be played: said once, and the CD is off", async () => {
    const page = new Page();
    page.refuses = Object.assign(new Error("not a sound"), { name: "NotSupportedError" });
    page.begin(EUROPE);
    await new Promise((done) => setTimeout(done));
    page.players[0]!.onerror?.call(null as never, undefined as never);
    assert.deepEqual([page.failures.length, page.cd.isOn], [1, false]);
});

test("is there a CD soundtrack? Only if the server has the intro's track, and not a page in its place", async () => {
    const answers = (status: number, type: string) => (): Promise<Response> => Promise.resolve(new Response(null, { status, headers: { "Content-Type": type } }));
    assert.equal(await hasCdMusic("music/06.mp3", answers(200, "audio/mpeg")), true);
    assert.equal(await hasCdMusic("music/06.mp3", answers(404, "audio/mpeg")), false);
    assert.equal(await hasCdMusic("music/06.mp3", answers(200, "text/html; charset=utf-8")), false);
    assert.equal(await hasCdMusic("music/06.mp3", () => Promise.reject(new TypeError("no network"))), false);
});
