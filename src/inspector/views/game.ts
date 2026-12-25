// The state of the game at a glance.
import { g } from "../../game/gen/globals.ts";
import { GLOBALS } from "../../game/gen/layout.ts";
import { FAME, ID_NONE } from "../../game/gen/limits.ts";
import { fame_ptr } from "../../game/main_exe/core/tables.ts";
import { hex, nameOf, textAt } from "../records.ts";
import { makeTable, setRows, type Tools, type View } from "../view.ts";

const FIRST_YEAR = 1501;
const two = (value: number): string => String(value).padStart(2, "0");
const meaning = (name: string): string => GLOBALS.find((field) => field.name === name)?.what ?? "";

/** What there is to see: name, value, and what one should know about it. */
function facts(): [string, string, string][] {
    const { year, month, day } = g.date;
    const tick = g.time_tick;
    const { trade, piracy, adventure, title } = fame_ptr(g.hero_id < FAME.count ? g.hero_id : 0);
    const port = g.cur_port;
    return [
        ["Date", `${textAt(g.month_abbrev_ptrs(month))} ${day + 1}, ${year + FIRST_YEAR}`, ""],
        ["Time", `${two(Math.floor(tick / 3))}:${two(tick % 3 * 20)}`, `step ${tick} of 72 in a day`],
        ["Port", port === ID_NONE ? "at sea" : `${port} ${nameOf("PortId", port)}`, ""],
        ["Hero", `${g.hero_id} ${nameOf("PersonId", g.hero_id)}`, ""],
        ["Gold", String(g.gold), `in the bank ${g.bank_hundreds * 100 + g.bank_remainder}`],
        ["Fame", `trade ${trade}, piracy ${piracy}, adventure ${adventure}`, `title ${title}, 0 (none) to 9 (Duke)`],
        ["Random number", hex(g.rand_state, 8), meaning("rand_state")],
        ["Weather", hex(g.weather, 2), meaning("weather")],
        ["Wind", hex(g.wind, 2), meaning("wind")],
        ["Options of the game", hex(g.options, 2), meaning("options")],
        ["Story of the hero", `chapter ${g.snr_hero.section}, part ${g.snr_hero.subsection}`, "255 = finished"],
        ["Story of all", `chapter ${g.snr_shared.section}, part ${g.snr_shared.subsection}`, "255 = finished"],
    ];
}

export class GameView implements View {
    public readonly title = "Game";
    readonly #tools: Tools;
    #rows!: HTMLTableSectionElement;

    public constructor(tools: Tools) {
        this.#tools = tools;
    }

    public build(place: HTMLElement): void {
        this.#rows = makeTable(place, [], "lines");
    }

    public refresh(): void {
        const { focus, options = [] } = this.#tools.report ?? {};
        setRows(this.#rows, [
            ...facts(),
            ["Menu cursor", focus ? `item ${focus.item + 1} of ${focus.count}: ${focus.label?.text ?? "?"}` : "nowhere", focus && !focus.enabled ? "can't be chosen" : ""],
            ["Changes to the original", options.join(", ") || "none", ""],
        ]);
    }
}
