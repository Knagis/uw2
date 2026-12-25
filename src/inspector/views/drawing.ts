// What has been drawn since the panel was opened: what is under the mouse, and the last operations. Pointing at a line shows its place.
import type { Report } from "../../game/shared/report.ts";
import { describeAll, type DrawnLine, describeDrawn, describeOp, DrawnList } from "../drawn.ts";
import { make, makeTable, seconds, setRows, setText, type Tools, type View } from "../view.ts";

const UNDER_MOUSE = 8, LAST = 400;
const HEADINGS = ["s", "what", "place", "from"];

export class DrawingView implements View {
    public readonly title = "Drawing";
    readonly #tools: Tools;
    readonly #drawn = new DrawnList();
    #filter = "";
    #colors!: HTMLElement;
    #mouse!: HTMLElement;
    #under!: Lines;
    #last!: Lines;
    #count!: HTMLElement;

    public constructor(tools: Tools) {
        this.#tools = tools;
    }

    public build(place: HTMLElement): void {
        this.#colors = make("div", { className: "colors" }, ...Array.from({ length: 16 }, (_, i) => make("span", {}, String(i))));
        this.#mouse = make("h3");
        place.append(this.#colors, this.#mouse);
        this.#under = new Lines(place, this.#tools);
        const filter = make("input", { type: "search", placeholder: "only with this text, e.g. KAO or window" });
        filter.oninput = () => {
            this.#filter = filter.value.trim().toLowerCase();
            this.refresh();
        };
        this.#count = make("h3");
        place.append(this.#count, filter);
        this.#last = new Lines(place, this.#tools, "lines short");
    }

    public receive({ drawn }: Report): void {
        this.#drawn.add(drawn);
    }

    public forget(after: number): void {
        this.#drawn.forget(after);
    }

    public leave(): void {
        this.#tools.mark(undefined);
    }

    public refresh(): void {
        const { mouse, report } = this.#tools;
        for (const [i, color] of [...this.#colors.children].entries()) {
            const [red, green, blue] = report?.palette.subarray(3 * i) ?? [];
            (color as HTMLElement).style.backgroundColor = `rgb(${red! * 4} ${green! * 4} ${blue! * 4})`;
            (color as HTMLElement).title = `colour ${i}: ${red}, ${green}, ${blue} of 63`;
        }
        const under = mouse ? this.#drawn.at(mouse.x, mouse.y, UNDER_MOUSE) : [];
        setText(this.#mouse, !mouse ? "Point at the picture to see what is drawn there"
            : `Under the mouse at ${mouse.x}, ${mouse.y}${under.length > 0 ? ", the newest first" : ": nothing has been drawn since the panel was opened"}`);
        this.#under.show(under.flatMap((one) => describeAll([one]))); // the character itself, not its text
        setText(this.#count, `Last drawn (${this.#drawn.size} places since the panel was opened)`);
        const filter = this.#filter;
        this.#last.show(describeAll(this.#drawn.newest(LAST, ({ what }) => what.op.kind !== "dacWrite"
            && (filter === "" || `${describeOp(what.op)} ${describeDrawn(what)}`.toLowerCase().includes(filter)))));
    }
}

/** A list of operations. It stands still while the mouse is on it. */
class Lines {
    readonly #body: HTMLTableSectionElement;
    #shown: readonly DrawnLine[] = [];

    public constructor(place: HTMLElement, tools: Tools, className = "lines") {
        this.#body = makeTable(place, HEADINGS, className);
        this.#body.onmouseover = ({ target }) => {
            tools.mark(this.#shown[(target as Element).closest("tr")!.sectionRowIndex]?.area);
        };
        this.#body.onmouseleave = () => tools.mark(undefined);
    }

    public show(list: readonly DrawnLine[]): void {
        if (this.#body.matches(":hover")) {
            return;
        }
        this.#shown = list;
        setRows(this.#body, list.map(({ at, area, what, from }) => [seconds(at), what, area ? `${area.x}, ${area.y}: ${area.w} × ${area.h}` : "", from]),
            (row) => (row.title = row.cells[3]!.textContent));
    }
}
