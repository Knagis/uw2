// Reads the game's memory for the diagnostics panel: any record or global that gen/layout.ts describes, as text. The page sees the memory of the
// running game directly, so a number may be caught just while it changes; when the game stands still everything fits together.
import { g } from "../game/gen/globals.ts";
import { type Field, GLOBALS, LAYOUTS } from "../game/gen/layout.ts";
import { ITEMS, NATIONS, NOBLES, PERSONS, PORTS, SHIP_TEMPLATE_FIRST, SHIP_TYPES, SHIPS, type Table, WAITRESSES } from "../game/gen/limits.ts";
import { ID_NUMBER_TYPES } from "../game/gen/ids.ts";
import { Item, Noble, Person, Port, Ship, Waitress } from "../game/gen/types.ts";
import { ds } from "../game/machine/mem.ts";

/** "0E28" */
export const hex = (value: number, digits = 4): string => value.toString(16).toUpperCase().padStart(digits, "0");

/** The text at this address, up to its end or so many characters. */
export function textAt(p: number, most = 60): string {
    let text = "";
    for (let c = ds.rd8(p); c !== 0 && text.length < most; c = ds.rd8(p + text.length)) {
        text += c >= 0x20 && c < 0x7F ? String.fromCharCode(c) : "·";
    }
    return text;
}

// ------------------------------------------------------------ IDs
interface Named {
    readonly count: number;
    readonly name: (id: number) => string;
}
const inTable = (table: Table, text: (p: number) => string): Named => ({ count: table.count, name: (id) => text(table.base + id * table.size) });
const person = inTable(PERSONS, (p) => `${textAt(new Person(p).given_name)} ${textAt(new Person(p).family_name)}`.trim());

/** What the IDs of these types stand for. The others are only numbers. */
const NAMES: Readonly<Record<string, Named>> = {
    PersonId: person, HeroId: person,
    PortId: inTable(PORTS, (p) => textAt(new Port(p).name)),
    ShipId: inTable(SHIPS, (p) => textAt(new Ship(p).name)),
    ItemId: inTable(ITEMS, (p) => textAt(new Item(p).name)),
    NobleId: inTable(NOBLES, (p) => textAt(new Noble(p).name)),
    WaitressId: inTable(WAITRESSES, (p) => textAt(new Waitress(p).name)),
    ShipTypeId: { count: SHIP_TYPES.count, name: (id) => textAt(new Ship(SHIPS.base).at(SHIP_TEMPLATE_FIRST + id).name) },
    NationId: { count: NATIONS.count - 1, name: (id) => textAt(g.nation_names(id)) },
    GoodsId: { count: GLOBALS.find(({ name }) => name === "goods_names")!.dims[0]!, name: (id) => textAt(g.goods_names(id)) },
};

/** The name that belongs to an ID: "Lisbon". Empty: it has none. */
export function nameOf(type: string, id: number): string {
    const named = NAMES[type];
    return named && id < named.count ? named.name(id) : "";
}

// ------------------------------------------------------------ fields
const SIZES: Readonly<Record<string, number>> = { u8: 1, s8: 1, char: 1, u16: 2, s16: 2, u32: 4, s32: 4 };
const numberType = (type: string): string => (ID_NUMBER_TYPES as Readonly<Record<string, string>>)[type] ?? type;

/** Size of one element in bytes. */
const elementSize = ({ type, pointer }: Field): number => (pointer ? 2 : LAYOUTS[type]?.size ?? SIZES[numberType(type)] ?? 1);
const elements = ({ dims }: Field): number => dims.reduce((product, length) => product * length, 1);
export const sizeOf = (field: Field): number => elementSize(field) * elements(field);
/** A text, or an array of texts of the same length; the last length is that of one text. */
const isTextField = ({ type, pointer, dims }: Field): boolean => type === "char" && !pointer && dims.length > 0;
const isRecord = ({ type, pointer }: Field): boolean => !pointer && type in LAYOUTS;

function readNumber(type: string, p: number): number {
    switch (numberType(type)) {
        case "s8":
            return ds.rds8(p);
        case "u16":
            return ds.rd16(p);
        case "s16":
            return ds.rds16(p);
        case "u32":
            return ds.rd32(p);
        case "s32":
            return ds.rds32(p);
        default:
            return ds.rd8(p);
    }
}

/** Does its meaning speak of single bits ("0x40 = visited")? 0xFF = none is an ordinary number. */
const hasBits = ({ what }: Field): boolean => /0x(?!F+\b)[0-9A-F]+ =|\bbits? \d/.test(what);

/** One element: "12", "0x50", "0 Lisbon", "none", or where a pointer points to. */
function elementText(field: Field, p: number): string {
    if (field.pointer) {
        const to = ds.rd16(p);
        const first = LAYOUTS[field.type]?.fields[0]; // a pointer to a record isn't one to its first field
        return field.type === "char" ? `"${textAt(to)}"` : `→ ${placeName(to).replace(`.${first?.name}`, "")}`;
    }
    const value = readNumber(field.type, p);
    if (numberType(field.type) === field.type) {
        return hasBits(field) ? `0x${hex(value, 2 * elementSize(field))}` : String(value);
    }
    if (value === (elementSize(field) === 1 ? 0xFF : 0xFFFF)) {
        return "none";
    }
    return `${value} ${nameOf(field.type, value)}`.trim();
}

/** More elements than this aren't written out. */
const MOST = 24;

/** The value of a field at address `p` in words. Undefined: it's a record with fields of its own, or nobody knows what it is. */
export function valueText(field: Field, p: number): string | undefined {
    if (isRecord(field) || field.type === "") {
        return undefined;
    }
    let count = elements(field), size = elementSize(field);
    const isText = isTextField(field);
    if (isText) {
        size = field.dims.at(-1)!;
        count = size === 0 ? 1 : count / size;
    }
    const all = Array.from({ length: Math.min(count, MOST) }, (_, i) => (isText ? `"${textAt(p + i * size, size || 60)}"` : elementText(field, p + i * size)));
    return all.join(field.dims.length > 0 && !isText && numberType(field.type) === field.type ? " " : ", ") + (count > MOST ? " …" : "");
}

export interface Line {
    /** "ships[0].sailors" */
    readonly name: string;
    readonly at: number;
    readonly value: string;
    readonly what: string;
}

/** For something of an unknown type: its first bytes, up to the next global. */
function bytesText(p: number): string {
    const next = GLOBALS.find(({ at }) => at > p)?.at ?? p + 1;
    return Array.from({ length: Math.min(next - p, 8) }, (_, i) => hex(ds.rd8(p + i), 2)).join(" ");
}

/** A field with its value; a record with all of its fields, one line each. `p`: its address. */
export function linesOf(field: Field, p: number, name = field.name): Line[] {
    if (!isRecord(field)) {
        return [{ name, at: p, value: valueText(field, p) ?? bytesText(p), what: field.what }];
    }
    const { size } = LAYOUTS[field.type]!;
    return Array.from({ length: elements(field) }, (_, i) =>
        recordLines(field.type, p + i * size, `${name}${field.dims.length > 0 ? `[${i}]` : ""}.`)).flat();
}

/** All fields of the record of this type at address `p`. `prefix`: what their names begin with. */
export function recordLines(type: string, p: number, prefix = ""): Line[] {
    return LAYOUTS[type]!.fields.flatMap((field) => linesOf(field, p + field.at, prefix + field.name));
}

// ------------------------------------------------------------ addresses
/** The last global that begins at or before this address. */
function globalBefore(p: number): Field | undefined {
    return GLOBALS.findLast(({ at }) => at <= p);
}

/** What a place in a field is called: "[3].loyalty". `rest`: bytes from its beginning. */
function inside(field: Field, rest: number): string {
    let size = sizeOf(field), text = "";
    for (const length of isTextField(field) ? field.dims.slice(0, -1) : field.dims) {
        size = length === 0 ? elementSize(field) : size / length;
        text += `[${Math.floor(rest / size)}]`;
        rest %= size;
    }
    if (isRecord(field)) {
        const inner = LAYOUTS[field.type]!.fields.find((f) => f.at <= rest && rest < f.at + sizeOf(f));
        return inner ? `${text}.${inner.name}${inside(inner, rest - inner.at)}` : `${text}+${rest}`;
    }
    return rest > 0 ? `${text}+${rest}` : text;
}

/** The name of an address in DGROUP: "persons[3].loyalty", or "DS:BFFF" if nothing known is there. */
export function placeName(p: number): string {
    const global = globalBefore(p);
    const open = global?.dims.includes(0);
    if (!global || (!open && p >= global.at + Math.max(sizeOf(global), 1))) {
        return `DS:${hex(p)}`;
    }
    return global.name + inside(global, p - global.at);
}

/** The globals with at least one byte in this range. */
export function globalsIn(from: number, to: number): Field[] {
    return GLOBALS.filter((field) => field.at < to && field.at + Math.max(sizeOf(field), 1) > from);
}

/** The globals whose name has this in it, those that begin with it first. */
export function findGlobals(text: string): Field[] {
    const wanted = text.trim().toLowerCase().replaceAll(" ", "_");
    return GLOBALS.filter(({ name }) => name.includes(wanted)).sort((a, b) => Number(b.name.startsWith(wanted)) - Number(a.name.startsWith(wanted)));
}

// ------------------------------------------------------------ tables
/** An array of records, such as all ports. */
export interface RecordTable {
    readonly field: Field;
    /** The type of the record's number, if it has one, which also knows its name. */
    readonly id: string | undefined;
}

/** The IDs that number these tables. They also come first in the list. */
const TABLE_IDS: Readonly<Record<string, string>> = {
    ports: "PortId", port_economy: "PortId", persons: "PersonId", ships: "ShipId", fleets: "FleetId", dock_slots: "ShipSlotId", supplies: "ShipSlotId",
    nations: "NationId", fame: "HeroId", items: "ItemId", discoveries: "DiscoveryId", nobles: "NobleId", waitresses: "WaitressId",
    ship_types: "ShipTypeId",
};
const known = Object.keys(TABLE_IDS);

export const TABLES: readonly RecordTable[] = GLOBALS
    .filter((field) => isRecord(field) && field.dims.length === 1 && field.dims[0]! > 1)
    .map((field) => ({ field, id: TABLE_IDS[field.name] }))
    .sort((a, b) => Number(b.id !== undefined) - Number(a.id !== undefined) || known.indexOf(a.field.name) - known.indexOf(b.field.name));
