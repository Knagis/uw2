// The game's tables, such as ports, persons, ships and fleets: one line for each record, and all about the chosen one below.
import { LAYOUTS } from "../../game/gen/layout.ts";
import { nameOf, recordLines, type RecordTable, TABLES, valueText } from "../records.ts";
import { make, makeTable, setRows, setText, type Tools, type View } from "../view.ts";

export class TablesView implements View {
    public readonly title = "Tables";
    readonly #tools: Tools;
    #table: RecordTable = TABLES[0]!;
    #chosen = 0;
    #list!: HTMLElement;
    #rows!: HTMLTableSectionElement;
    #heading!: HTMLElement;
    #details!: HTMLTableSectionElement;

    public constructor(tools: Tools) {
        this.#tools = tools;
    }

    public build(place: HTMLElement): void {
        const choice = make("select", { title: "Table" }, ...TABLES.map(({ field: { name, dims } }) => make("option", { value: name }, `${name} (${dims[0]})`)));
        choice.onchange = () => {
            this.#table = TABLES.find(({ field }) => field.name === choice.value)!;
            this.#chosen = 0;
            this.#buildList();
            this.refresh();
        };
        this.#list = make("div", { className: "list" });
        this.#heading = make("h3");
        const below = make("div", { className: "details" }, this.#heading);
        place.append(choice, this.#list, below);
        this.#details = makeTable(below, [], "lines");
        this.#buildList();
    }

    /** The columns: whatever fits on a line. Records inside of the record are only in the details. */
    get #columns() {
        return LAYOUTS[this.#table.field.type]!.fields.filter(({ type, dims }) => !(type in LAYOUTS) && (type === "char" || dims.length === 0));
    }

    #buildList(): void {
        this.#list.replaceChildren();
        this.#rows = makeTable(this.#list, ["", ...this.#columns.map(({ name }) => name.replaceAll("_", " "))]);
        this.#columns.forEach(({ what }, i) => (this.#list.querySelectorAll("th")[i + 1]!.title = what));
        this.#rows.onclick = ({ target }) => {
            this.#chosen = (target as Element).closest("tr")!.sectionRowIndex;
            this.refresh();
        };
    }

    public refresh(): void {
        const { field: { name, type, at, dims }, id } = this.#table;
        const { size, what } = LAYOUTS[type]!;
        const columns = this.#columns;
        const named = columns.some((column) => column.type === "char");
        setRows(this.#rows, Array.from({ length: dims[0]! }, (_, i) => [
            named || !id ? String(i) : `${i} ${nameOf(id, i)}`,
            ...columns.map((field) => (valueText(field, at + i * size + field.at) ?? "").replace(/^"(.*)"$/, "$1")),
        ]), (row, i) => row.classList.toggle("chosen", i === this.#chosen));

        const p = at + this.#chosen * size;
        setText(this.#heading, `${name}[${this.#chosen}] ${id ? nameOf(id, this.#chosen) : ""} — ${what}`);
        const lines = recordLines(type, p);
        setRows(this.#details, lines.map(({ name: field, value, what: meaning }) => [field, value, meaning]), (row, i) => {
            row.title = `${name}: show this in the memory`;
            row.onclick = () => this.#tools.showMemory(lines[i]!.at);
        });
    }
}
