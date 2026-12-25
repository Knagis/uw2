// Time: the PC's clock, how often the game reads, and how fast everything is.
import { CLOCKS_PER_SECOND } from "../../game/machine/clock.ts";
import type { Report } from "../../game/shared/report.ts";
import { makeTable, setRows, type Tools, type View } from "../view.ts";

/** The values below are about so many last pictures: two seconds. */
const PICTURES = 120;

export class TimeView implements View {
    public readonly title = "Time";
    readonly #tools: Tools;
    #rows!: HTMLTableSectionElement;
    /** The last reports, and when each of them came. */
    #last: { readonly report: Pick<Report, "now" | "reads" | "worked">; readonly real: number }[] = [];

    public constructor(tools: Tools) {
        this.#tools = tools;
    }

    public build(place: HTMLElement): void {
        this.#rows = makeTable(place, [], "lines");
    }

    public receive({ now, reads, worked }: Report): void {
        this.#last.push({ report: { now, reads, worked }, real: performance.now() });
        this.#last.splice(0, this.#last.length - PICTURES);
    }

    public forget(): void {
        this.#last = [];
    }

    public refresh(): void {
        const { report, frames } = this.#tools;
        const first = this.#last[0], last = this.#last.at(-1);
        if (!report || !first || !last) {
            return;
        }
        const virtual = (last.report.now - first.report.now) / CLOCKS_PER_SECOND, real = (last.real - first.real) / 1000;
        const worked = this.#last.map((one) => one.report.worked);
        setRows(this.#rows, [
            ["Time in the PC", `${(report.now / CLOCKS_PER_SECOND).toFixed(3)} s`, `${report.now} clocks of the timer chip`],
            ["Timer interrupts", String(report.irq0), "291.3 a second"],
            ["Reads", String(report.reads), "how often the game has asked for a key, the time or the sound driver"],
            ["Reads a second", virtual > 0 ? String(Math.round((last.report.reads - first.report.reads) / virtual)) : "–", "in the PC's time: few while the game waits for the clock, about 85,000 in a menu"],
            ["Speed", real > 0 ? `${(virtual / real).toFixed(2)} ×` : "–", "the PC's time compared with the real one"],
            ["The game's work", summary(worked), "in its Worker for each picture; there are 17 ms for it"],
            ["The page's pictures", summary(frames), "from one picture of the browser to the next"],
            ["Can go back", `${report.canGoBack.toFixed(0)} s`, "from the streets of a town on, and since the panel was opened"],
        ]);
    }
}

/** "0.3 ms, at most 4.1 ms" */
function summary(values: readonly number[]): string {
    if (values.length === 0) {
        return "–";
    }
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    return `${mean.toFixed(1)} ms, at most ${Math.max(...values).toFixed(1)} ms`;
}
