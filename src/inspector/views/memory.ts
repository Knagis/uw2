// The memory by address, with the names that are known, and the named variables by name.
import type { Field } from "../../game/gen/layout.ts";
import { ds, ram } from "../../game/machine/mem.ts";
import { findGlobals, globalsIn, hex, linesOf, placeName } from "../records.ts";
import { make, makeTable, setRows, setText, type Tools, type View } from "../view.ts";

const ROWS = 16, COLUMNS = 16, BYTES = ROWS * COLUMNS;
/** Lines of the list below. */
const MOST = 150;

export class MemoryView implements View {
    public readonly title = "Memory";
    readonly #tools: Tools;
    /** Undefined: DGROUP, where the names are. */
    #segment: number | undefined;
    #from = 0x0E20;
    /** What is searched for, if it isn't an address. */
    #search = "";
    #input!: HTMLInputElement;
    #dump!: HTMLTableSectionElement;
    #place!: HTMLElement;
    #names!: HTMLTableSectionElement;
    /** The bytes as they were at the last look. */
    #before: Uint8Array | undefined;

    public constructor(tools: Tools) {
        this.#tools = tools;
    }

    public build(place: HTMLElement): void {
        this.#input = make("input", { type: "search", placeholder: "0E28, 9000:0000 or part of a name", title: "Address in DGROUP, far address, or part of a name" });
        this.#input.oninput = () => this.#find(this.#input.value.trim());
        const move = (text: string, by: number): HTMLElement => make("button", { type: "button", onclick: () => this.#go(this.#from + by) }, text);
        this.#place = make("p", {}, "Point at a byte for its name.");
        place.append(make("div", { className: "buttons" }, this.#input, move("▲", -BYTES), move("▼", BYTES)));
        this.#dump = makeTable(place, [], "dump");
        place.append(this.#place);
        this.#names = makeTable(place, ["address", "name", "value", "meaning"], "lines");
        this.#dump.onmousemove = ({ target }) => {
            const { row, column } = (target as HTMLElement).dataset;
            if (column) {
                const at = this.#from + Number(row) * COLUMNS + Number(column);
                setText(this.#place, this.#segment === undefined ? `DS:${hex(at & 0xFFFF)} ${placeName(at & 0xFFFF)}` : `${hex(this.#segment)}:${hex(at & 0xFFFF)}`);
            }
        };
        this.#dump.parentElement!.onwheel = (e) => {
            e.preventDefault();
            this.#go(this.#from + Math.sign(e.deltaY) * 4 * COLUMNS);
        };
    }

    /** Opens it at an address of DGROUP. */
    public show(address: number): void {
        this.#segment = undefined;
        this.#search = "";
        this.#input.value = hex(address);
        this.#go(address);
    }

    #go(address: number): void {
        this.#from = address & 0xFFF0;
        this.#before = undefined;
        this.refresh();
    }

    #find(text: string): void {
        const [, segment, offset] = /^(?:([0-9a-f]{1,4}):|ds:)?([0-9a-f]{1,4})$/i.exec(text) ?? [];
        // "fade" and "face" are addresses too, but somebody who means a name goes on writing
        this.#search = offset === undefined ? text : "";
        this.#segment = segment === undefined ? undefined : parseInt(segment, 16);
        const address = offset === undefined ? findGlobals(text)[0]?.at : parseInt(offset, 16);
        this.#go(address ?? this.#from);
    }

    public refresh(): void {
        const at = (i: number): number => (this.#from + i) & 0xFFFF;
        const bytes = Uint8Array.from({ length: BYTES }, (_, i) => (this.#segment === undefined ? ds.rd8(at(i)) : ram.rd8(this.#segment, at(i))));
        const rows = Array.from({ length: ROWS }, (_, row) => {
            const part = [...bytes.subarray(row * COLUMNS, (row + 1) * COLUMNS)];
            const text = part.map((byte) => (byte >= 0x20 && byte < 0x7F ? String.fromCharCode(byte) : "·")).join("");
            return [hex(at(row * COLUMNS)), ...part.map((byte) => hex(byte, 2)), text];
        });
        const before = this.#before;
        setRows(this.#dump, rows, (line, row) => {
            for (let column = 0; column < COLUMNS; column++) {
                const cell = line.cells[column + 1]!, i = row * COLUMNS + column;
                Object.assign(cell.dataset, { row, column });
                cell.classList.toggle("new", before !== undefined && before[i] !== bytes[i]);
            }
        });
        this.#before = bytes;

        const fields: Field[] = this.#search ? findGlobals(this.#search) : this.#segment === undefined ? globalsIn(this.#from, this.#from + BYTES) : [];
        const lines = fields.flatMap((field) => linesOf(field, field.at)).filter(({ at: p }) => this.#search || (p >= this.#from && p < this.#from + BYTES)).slice(0, MOST);
        setRows(this.#names, lines.map(({ at: p, name, value, what }) => [hex(p), name, value, what]));
    }
}
