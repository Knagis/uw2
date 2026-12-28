// What has been drawn, for the diagnostics panel: the newest operation for every place of the picture, and all of it in words.
import type { Source } from "../game/machine/assets.ts";
import type { DrawOp } from "../game/machine/gfx_trace.ts";
import type { TextOrigin, TextShown, TextSource } from "../game/machine/text_trace.ts";
import type { Drawn, Stamped } from "../game/shared/report.ts";
import { hex, nameOf, placeName } from "./records.ts";

/** A rectangle of the 640 x 480 picture. */
export interface Area {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
}

/** Where on the picture it is. Undefined: nowhere, e.g. because it only changes a colour, or memory. */
export function areaOf(op: DrawOp): Area | undefined {
    const isElsewhere = (op.kind === "tile" && op.target) || (op.kind === "copyRect" && op.direction === "save");
    return "w" in op && !isElsewhere ? op : undefined;
}

/** Operations with the same key cover the same place in the same way, so only the last one counts. */
function keyOf(op: DrawOp): string {
    switch (op.kind) {
        case "dacWrite":
            return `${op.kind} ${op.index}`;
        case "paletteCycle":
            return op.kind;
        default: {
            const memory = op.kind === "tile" ? op.target : op.kind === "copyRect" && op.direction === "save" ? op.memory : undefined;
            return `${op.kind} ${op.x} ${op.y} ${op.w} ${op.h} ${memory ? `${memory.seg}:${memory.off}` : ""}`;
        }
    }
}

/** Enough for a town view with a full window in front of it. */
const ROOM = 4000;

export class DrawnList {
    /** In the order of drawing. */
    readonly #all = new Map<string, Stamped<Drawn>>();

    public add(drawn: readonly Stamped<Drawn>[]): void {
        for (const one of drawn) {
            const key = keyOf(one.what.op);
            this.#all.delete(key); // to the end
            this.#all.set(key, one);
        }
        for (const key of this.#all.keys()) {
            if (this.#all.size <= ROOM) {
                break;
            }
            this.#all.delete(key);
        }
    }

    /** Those after this timer interrupt. What they had replaced is gone too. */
    public forget(after: number): void {
        for (const [key, { at }] of this.#all) {
            if (at > after) {
                this.#all.delete(key);
            }
        }
    }

    public get size(): number {
        return this.#all.size;
    }

    /** The newest first. */
    public newest(most: number, which: (one: Stamped<Drawn>) => boolean = () => true): Stamped<Drawn>[] {
        return [...this.#all.values()].reverse().filter(which).slice(0, most);
    }

    /** What covers this pixel, the newest first: what is seen there, and what is behind it. */
    public at(x: number, y: number, most: number): Stamped<Drawn>[] {
        return this.newest(most, ({ what: { op } }) => {
            const area = areaOf(op);
            return area !== undefined && x >= area.x && x < area.x + area.w && y >= area.y && y < area.y + area.h;
        });
    }
}

// ------------------------------------------------------------ in words
const OPERATIONS = ["", ", and", ", or", ", xor"];

/** What it does: "tile 16 x 16", "character A". */
export function describeOp(op: DrawOp): string {
    switch (op.kind) {
        case "blit":
            return `picture${op.masked ? " with transparent parts" : ""}${op.format === "mono" ? ` in colour ${op.color}` : ""}${OPERATIONS[op.op]}`;
        case "tile":
            return `${op.target ? "tile, to memory" : op.size === 8 ? "pattern" : "tile"}${op.cell ? `, map ${op.cell.column}, ${op.cell.row} number ${op.cell.tile}` : ""}`;
        case "fill":
            return `area in colour ${op.color}${op.planes === 15 ? "" : `, planes ${op.planes}`}${op.wipeStep === undefined ? "" : `, step ${op.wipeStep} of a wipe`}`;
        case "glyph":
            return `character "${String.fromCharCode(op.code)}" in colour ${op.color}${OPERATIONS[op.op]}`;
        case "window":
            return `window, style ${op.style}`;
        case "copyRect":
            return op.direction === "save" ? "screen kept in memory" : "screen put back";
        case "xorRect":
            return `area xor ${op.color}`;
        case "maskedSprite":
            return op.ours ? "sprite, made by an option" : "sprite";
        case "pictureDecode":
            return "packed picture";
        case "dacWrite":
            return `colour ${op.index} = ${op.red}, ${op.green}, ${op.blue}`;
        case "paletteCycle":
            return op.running ? `colours cycle, ${op.frames} sets` : "colours stop";
        case "cursor":
            return `mouse pointer ${op.visible ? "drawn" : "removed"}`;
        case "planeCopy":
            return `planes ${op.planes}${op.source ? "" : ", moved left"}${op.dither === undefined ? "" : ", dithered"}`;
    }
}

/** Where the pixels come from: "CHAR.LZW entry 3 +80". */
export function describeSource(source: Source | undefined): string {
    if (!source) {
        return "";
    }
    const { asset, from, modified } = source;
    const rest = `${from > 0 ? ` +${hex(from, 2)}` : ""}${modified ? ", changed" : ""}`;
    switch (asset.kind) {
        case "file":
            return asset.file + rest;
        case "ls11":
            return `${asset.file} entry ${asset.entry}${rest}`;
        case "graph":
            return `${asset.file} record ${asset.record}`;
        case "face":
            return `${asset.file} face: set ${asset.set}, hair ${asset.hair}, chin ${asset.chin}, eyes ${asset.eyes}, nose ${asset.nose}, mouth ${asset.mouth}${rest}`;
        case "composed":
            return `${asset.layers.map((layer) => describeSource(layer) || "?").join(" + ")}${rest}`;
        case "shrunk":
            return `${describeSource(asset.tile)} at half its size${rest}`;
        case "text":
            return describeText(asset);
    }
}

/** Where a text comes from: "message 951", "name of port 0". */
export function describeTextSource(source: TextSource | undefined): string {
    switch (source?.kind) {
        case undefined:
            return "put together";
        case "message":
            return `message ${source.number}`;
        case "menu":
            return `menu ${source.menu} item ${source.item}`;
        case "story":
            return `SNR${source.script}.MES entry ${source.entry}${source.line === undefined ? "" : ` line ${source.line}`}`;
        case "name":
            return `${source.field} of ${source.of} ${source.id}`;
        case "literal":
            return placeName(source.address);
        case "file":
            return `${source.file} +${hex(source.from)}`;
        case "ours":
            return `our text "${source.name}"`;
    }
}

export function describeText({ source, args }: TextOrigin): string {
    const values = args.map((arg) => (typeof arg === "number" ? String(arg) : `"${arg.text}" (${describeTextSource(arg.source)})`));
    return describeTextSource(source) + (values.length > 0 ? ` with ${values.join(", ")}` : "");
}

/** One line of a list of operations. */
export interface DrawnLine {
    readonly at: number;
    readonly area: Area | undefined;
    readonly what: string;
    readonly from: string;
}

/** The operations in words, one line each; the characters of a text that follow each other become one line with the whole text. */
export function describeAll(drawn: readonly Stamped<Drawn>[]): DrawnLine[] {
    const lines: DrawnLine[] = [];
    let before: Drawn["text"];
    for (const { at, what } of drawn) {
        const area = areaOf(what.op), last = lines.at(-1);
        if (what.text && what.text === before && area && last?.area) { // the last character comes first
            const x = Math.min(area.x, last.area.x), y = Math.min(area.y, last.area.y);
            const [right, bottom] = [Math.max(area.x + area.w, last.area.x + last.area.w), Math.max(area.y + area.h, last.area.y + last.area.h)];
            lines[lines.length - 1] = { ...last, what: "text", area: { x, y, w: right - x, h: bottom - y } };
        } else {
            lines.push({ at, area, what: describeOp(what.op), from: describeDrawn(what) });
        }
        before = what.text;
    }
    return lines;
}

const shorten = (text: string): string => (text.length > 40 ? `${text.slice(0, 39)}…` : text).replaceAll("\n", " ");
const describeShown = (text: TextShown): string => `"${shorten(text.text)}", ${describeText(text)}`;

/** The IDs that a scene says with what it draws. */
const FACT_IDS: Readonly<Record<string, string>> = { port: "PortId", person: "PersonId" };

/** Source, text and what the scene knows about it. */
export function describeDrawn({ op, source, text, context }: Drawn): string {
    const facts = Object.entries(context ?? {}).filter(([, value]) => value !== undefined).map(([fact, value]) => {
        const name = typeof value === "number" && FACT_IDS[fact] ? nameOf(FACT_IDS[fact], value) : "";
        return `${fact} ${typeof value === "object" ? JSON.stringify(value) : String(value)}${name && ` ${name}`}`;
    });
    const from = describeSource(source) || ("source" in op && op.source ? `from ${hex(op.source.seg)}:${hex(op.source.off)}` : "");
    return [text && describeShown(text), from, facts.join(", ")].filter(Boolean).join(" — ");
}
