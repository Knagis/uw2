// What the game tells about itself, one line each, the newest first: its texts, what happens in it, what the sound driver does.
import { SONGS } from "../../game/machine/fmdrv/sounds.ts";
import type { AudioEvent } from "../../game/machine/audio.ts";
import type { GameEvent } from "../../game/machine/game_events.ts";
import type { TextShown } from "../../game/machine/text_trace.ts";
import type { Report, Stamped } from "../../game/shared/report.ts";
import { describeText } from "../drawn.ts";
import { nameOf } from "../records.ts";
import { makeTable, seconds, setRows, type View } from "../view.ts";

const MOST = 200;

/** The last things of one kind. `words`: the columns after the time. */
export class Log<T> {
    readonly #headings: readonly string[];
    readonly #words: (one: T) => string[];
    #all: Stamped<T>[] = [];
    #rows!: HTMLTableSectionElement;

    public constructor(headings: readonly string[], words: (one: T) => string[]) {
        this.#headings = ["s", ...headings];
        this.#words = words;
    }

    public build(place: HTMLElement): void {
        this.#rows = makeTable(place, this.#headings, "lines");
    }
    public add(more: readonly Stamped<T>[]): void {
        if (more.length > 0) {
            this.#all = [...more.toReversed(), ...this.#all].slice(0, MOST);
        }
    }
    public forget(after: number): void {
        this.#all = this.#all.filter(({ at }) => at <= after);
    }
    public refresh(): void {
        setRows(this.#rows, this.#all.map(({ at, what }) => [seconds(at), ...this.#words(what)]));
    }
}

/** A view that is only such a log. */
export class LogView<T> implements View {
    public readonly title: string;
    readonly #log: Log<T>;
    readonly #pick: (report: Report) => readonly Stamped<T>[];

    /** `pick`: where in the report its news are. */
    public constructor(title: string, pick: (report: Report) => readonly Stamped<T>[], log: Log<T>) {
        this.title = title;
        this.#pick = pick;
        this.#log = log;
    }

    public build(place: HTMLElement): void {
        this.#log.build(place);
    }
    public receive(report: Report): void {
        this.#log.add(this.#pick(report));
    }
    public forget(after: number): void {
        this.#log.forget(after);
    }
    public refresh(): void {
        this.#log.refresh();
    }
}

/** "port 0 Lisbon, hero 0 Joao Franco" */
function describeFacts(facts: object): string {
    const types: Readonly<Record<string, string>> = { port: "PortId", hero: "PersonId", person: "PersonId", item: "ItemId", nation: "NationId" };
    return Object.entries(facts).map(([name, value]) => {
        const meaning = types[name] && typeof value === "number" ? nameOf(types[name], value) : "";
        return `${name} ${typeof value === "object" ? JSON.stringify(value) : String(value)}${meaning && ` ${meaning}`}`;
    }).join(", ");
}

export const textsView = (): View => new LogView("Texts", ({ texts }) => texts, new Log<TextShown>(["text", "place", "from"], (shown) =>
    [shown.text, `${shown.x},\u00A0${shown.y}`, describeText(shown)]));

export const eventsView = (): View => new LogView("Events", ({ events }) => events, new Log<GameEvent>(["date in the game", "what", ""], (event) => {
    const { kind, time: { year, month, day, tick }, ...facts } = event;
    return [`${day + 1}.${month + 1}.${year}, step ${tick}`, kind, describeFacts(facts)];
}));

/** One event of the sound driver. The notes alone would fill the log, so it is made without them. */
export function soundLog(): Log<AudioEvent> {
    return new Log<AudioEvent>(["what", ""], ({ type, ...facts }) => {
        const title = "song" in facts && facts.song !== undefined ? ` (${SONGS[facts.song].title})` : "";
        return [type, describeFacts(facts) + title];
    });
}
