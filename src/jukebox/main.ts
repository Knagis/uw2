// The page of the jukebox: every song and every sound effect, to listen to. They are played by a Worker in the same way as in the
// game (src/game/jukebox/worker.ts).
import { Sound } from "../audio/sound.ts";
import { Command, commandKey } from "../game/jukebox/commands.ts";
import type { JukeboxSetup } from "../game/jukebox/worker.ts";
import type { AudioEvent } from "../game/machine/audio.ts";
import { EFFECTS, SONGS, type SongId } from "../game/machine/fmdrv/sounds.ts";
import { InputRing } from "../game/shared/input_ring.ts";

const element = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const button = (id: string): HTMLButtonElement => element(id);
const slider = (id: string): HTMLInputElement => element(id);

if (!crossOriginIsolated) {
    // then there is no shared memory, and on other addresses than localhost no audio thread either
    const message = "This page only works from the port's own server (npm run serve), at an address that begins with http://localhost.";
    element("status").textContent = message;
    throw new Error(message);
}

const sound = new Sound();
const ring = new InputRing();

function ask(command: Command, which?: number): void {
    void sound.start();
    ring.send({ key: commandKey(command, which) });
}

function addRow(table: string, name: string, where: string, play: () => void): HTMLTableRowElement {
    const row = element<HTMLTableElement>(table).insertRow();
    const start = document.createElement("button");
    start.textContent = "Play";
    start.onclick = play;
    row.insertCell().append(start);
    row.insertCell().textContent = name;
    row.insertCell().textContent = where;
    return row;
}

const songRows = new Map<SongId, HTMLTableRowElement>();
for (const [id, { title, where }] of Object.entries(SONGS)) {
    const song = Number(id) as SongId;
    songRows.set(song, addRow("songs", `${id}. ${title}`, where, () => ask(Command.play, song)));
}
for (const [i, [name, { where }]] of Object.entries(EFFECTS).entries()) {
    addRow("sounds", name.replace("_", " "), where, () => ask(Command.effect, i));
}

button("stop").onclick = () => ask(Command.stop);
button("fade").onclick = () => ask(Command.fade);
button("silence").onclick = () => ask(Command.silence);
element<HTMLSelectElement>("speed").onchange = ({ target }) => ring.setSpeed(Number((target as HTMLSelectElement).value));
slider("music").oninput = slider("effects").oninput = () =>
    sound.setVolume(slider("music").valueAsNumber, slider("effects").valueAsNumber);

let suspended = false;
button("suspend").onclick = () => {
    suspended = !suspended;
    button("suspend").textContent = suspended ? "Resume sound" : "Suspend sound";
    void (suspended ? sound.suspend() : sound.resume());
};

/** What the game's sound driver reports. */
function show(event: AudioEvent): void {
    switch (event.type) {
        case "songStart":
        case "songStop":
            total.song = event.type === "songStart" ? event.song! : 0;
            for (const [song, row] of songRows) {
                row.className = event.type === "songStart" && song === event.song ? "playing" : "";
            }
            element("now").textContent = event.type === "songStart" && event.song ? `Plays: ${SONGS[event.song].title}` : "Nothing plays.";
            break;
        case "loop":
            element("now").textContent = `Plays: ${SONGS[event.song!].title}, for the ${event.times + 1}. time`;
            break;
        case "fade":
            element("now").textContent = "Fades out...";
    }
}

/** Since the page was opened. The test in a browser reads it. */
const total = { song: 0, frames: 0, batches: 0, late: 0, shifts: 0, leastSpare: 0, longestDelay: 0, peak: 0, load: 0, rate: 0 };
let level = 0;

function clear(): void {
    Object.assign(total, { frames: 0, batches: 0, late: 0, shifts: 0, leastSpare: Infinity, longestDelay: 0, peak: 0, load: 0 });
}
clear();

async function showStats(): Promise<void> {
    const stats = await sound.stats();
    level = Math.max(stats?.peak ?? 0, level * 0.8);
    element<HTMLMeterElement>("level").value = level;
    if (stats) {
        total.load = (total.load * total.frames + stats.load * stats.frames) / (total.frames + stats.frames);
        for (const what of ["frames", "batches", "late", "shifts"] as const) {
            total[what] += stats[what];
        }
        total.leastSpare = Math.min(total.leastSpare, stats.leastSpare);
        total.longestDelay = Math.max(total.longestDelay, stats.longestDelay);
        total.peak = Math.max(total.peak, stats.peak);
        total.rate = stats.rate;
        element("status").textContent = `${stats.rate} samples per second, ${stats.longestDelay.toFixed(0)} ms ` +
            `behind the game (and what the browser needs), audio thread ${(100 * total.load).toFixed(0)} % busy, ` +
            `late writes: ${total.late}, shifts: ${total.shifts}`;
    }
    setTimeout(() => void showStats(), 100);
}

const file = async (name: string): Promise<Uint8Array> => new Uint8Array(await (await fetch(`game/${name}`)).arrayBuffer());

const worker = new Worker(new URL("../game/jukebox/worker.ts", import.meta.url), { type: "module" });
worker.onmessage = ({ data }: MessageEvent<AudioEvent>) => show(data);
const [exe, songs] = await Promise.all([file("MAIN.EXE"), file("D2.MML")]);
const setup: JukeboxSetup = { port: sound.port, clock: sound.clock, input: ring.memory, exe, songs };
worker.postMessage(setup, [sound.port]);
void showStats();

Object.assign(globalThis, { jukebox: { sound, total, clear } });
