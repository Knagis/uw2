// The sound: which song, what each channel plays, and what the driver has done.
import { effectId, EFFECTS, SONGS } from "../../game/machine/fmdrv/sounds.ts";
import type { Channel } from "../../game/machine/fmdrv/state.ts";
import type { Report } from "../../game/shared/report.ts";
import { make, makeTable, setText, type Tools, type View } from "../view.ts";
import { soundLog } from "./logs.ts";

const CHANNELS = 6, MUSIC_CHANNELS = 4;
const NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const SILENT = 127;
/** Commands of every note. */
const NOTE_EVENTS: readonly string[] = ["noteOn", "noteOff", "voice", "volume", "slide"];

const noteName = (note: number): string => `${NOTES[note % 12]}${Math.floor(note / 12)}`;

interface ChannelRow {
    readonly mute: HTMLInputElement;
    readonly solo: HTMLInputElement;
    readonly note: HTMLElement;
    readonly level: HTMLMeterElement;
    readonly voice: HTMLElement;
}

export class SoundView implements View {
    public readonly title = "Sound";
    readonly #tools: Tools;
    readonly #log = soundLog();
    readonly #rows: ChannelRow[] = [];
    #song!: HTMLElement;

    public constructor(tools: Tools) {
        this.#tools = tools;
    }

    public build(place: HTMLElement): void {
        this.#song = make("h3");
        place.append(this.#song);
        const body = makeTable(place, ["channel", "mute", "solo", "note", "loudness", "instrument"], "channels");
        for (let i = 0; i < CHANNELS; i++) {
            const name = i < MUSIC_CHANNELS ? `music ${i}` : `effect ${i - MUSIC_CHANNELS}`;
            const box = (what: string): HTMLInputElement => make("input", { type: "checkbox", title: `${what} ${name}`, onchange: () => this.#mute() });
            const row: ChannelRow = { mute: box("mute"), solo: box("solo"), note: make("span"), level: make("meter", { min: 0, max: SILENT }), voice: make("span") };
            this.#rows.push(row);
            body.append(make("tr", {}, ...[name, row.mute, row.solo, row.note, row.level, row.voice].map((content) => make("td", {}, content))));
        }
        place.append(make("p", {}, "Only the loudspeaker is muted: the game and its driver notice nothing. A muted note fades out by itself."));
        place.append(make("h3", {}, "What the driver does, without single notes"));
        this.#log.build(place);
    }

    #mute(): void {
        const anySolo = this.#rows.some(({ solo }) => solo.checked);
        this.#tools.mute([...this.#rows.entries()].filter(([, { mute, solo }]) => mute.checked || (anySolo && !solo.checked)).map(([i]) => i));
    }

    public receive({ sounds }: Report): void {
        this.#log.add(sounds.filter(({ what }) => !NOTE_EVENTS.includes(what.type)));
    }

    public forget(after: number): void {
        this.#log.forget(after);
    }

    public refresh(): void {
        const { report } = this.#tools;
        if (!report) {
            return;
        }
        const { song, driver } = report;
        const fade = driver.fadeSteps > 0 ? `, fades out: step ${driver.fadeStep} of ${driver.fadeSteps}` : "";
        setText(this.#song, driver.song === 0 ? "No song plays" : `Song ${driver.song}: ${song ? `${SONGS[song].title} (${SONGS[song].where})` : "unknown"}${driver.repeat ? ", repeats" : ""}${fade}`);
        for (const [i, row] of this.#rows.entries()) {
            const channel = driver.channels[i]!;
            setText(row.note, channel.keyOn && channel.lastNote !== 0xFF ? noteName(channel.lastNote) : "–");
            row.level.value = channel.keyOn ? SILENT - Math.min(channel.volume + (i < MUSIC_CHANNELS ? driver.fadeLevel : 0), SILENT) : 0;
            setText(row.voice, i < MUSIC_CHANNELS ? `${report.voices[i] ?? "–"}` : describeEffect(channel));
        }
        this.#log.refresh();
    }
}

function describeEffect({ voiceOff, voiceSeg }: Channel): string {
    const effect = voiceSeg | voiceOff ? effectId(voiceOff) : undefined;
    return effect ? `${effect.replaceAll("_", " ")} (${EFFECTS[effect].where})` : "–";
}
