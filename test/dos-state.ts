// Files, DOS memory blocks and EMS memory for the comparison tests: the same state as the emulator's, as text.
// The other half is in tools/port/bridge.py (decomp repo).
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { dos } from "../src/game/machine/dos.ts";
import { dosMemory } from "../src/game/machine/dosmem.ts";
import { ems, PAGE_SIZE } from "../src/game/machine/ems.ts";
import { ram } from "../src/game/machine/mem.ts";
import { SAVE_FILE } from "../src/game/shared/save_file.ts";

const GAME = resolve(import.meta.dirname, "../game"), RELEASE = resolve(import.meta.dirname, "../release");

export interface DosStateText {
    nextHandle: number;
    /** Handle, file name, position. */
    open: [number, string, number][];
    readOnly: boolean;
    /** Contents that differ from the game's files, as base64. */
    written: Record<string, string>;
    memoryStart: number;
    /** Segment and size in paragraphs. */
    blocks: [number, number][];
    /** Everything below: 16 KB pages as base64. While a page is mapped, its data is in the page frame and emsHandles has old data. */
    emsFrame: string;
    emsHandles: [number, string[]][];
    emsMapped: ([number, number] | null)[];
}

const decode = (text: string): Uint8Array => Uint8Array.from(Buffer.from(text, "base64"));
const encode = (data: Uint8Array): string => Buffer.from(data).toString("base64");
const byNumber = (a: readonly [number, ...unknown[]], b: readonly [number, ...unknown[]]): number => a[0] - b[0];
const FRAME = ems.frame << 4;
const FRAME_SIZE = ems.windows.length * PAGE_SIZE;

/** KOUKAI2.DAT is that of the release, without saved games: the one in game/ is the player's. */
export const gameFile = (name: string): Uint8Array => readFileSync(resolve(name === SAVE_FILE ? RELEASE : GAME, name));
const gameFileNames = [...readdirSync(GAME).filter((name) => !name.startsWith("KOUKAI2.")), SAVE_FILE];

/** All of the game's files are on the disk. `others` take the place of those with the same name. */
export function attachGameFiles(others: readonly (readonly [name: string, data: Uint8Array])[] = []): void {
    dos.attach([...gameFileNames.map((name) => [name, gameFile(name)] as const), ...others]);
}

export function setDosState(state: DosStateText): void {
    dos.restore({
        nextHandle: state.nextHandle,
        readOnly: state.readOnly,
        open: state.open.map(([handle, name, position]) => [handle, { name, position, changed: false }]),
        written: Object.entries(state.written).map(([name, text]) => [name, decode(text)]),
    });
    dosMemory.restore({ start: state.memoryStart, blocks: state.blocks });
    ram.write(FRAME, decode(state.emsFrame));
    ems.restore({
        handles: state.emsHandles.map(([handle, pages]) => [handle, pages.map((text) => ({ data: decode(text), assets: [] }))]),
        mapped: state.emsMapped,
    });
}

export function dosState(): DosStateText {
    const files = dos.save();
    const memory = dosMemory.save();
    const { handles, mapped } = ems.save();
    const changed = files.written.filter(([name, data]) => !gameFileNames.includes(name) || Buffer.compare(data, gameFile(name)) !== 0);
    return {
        nextHandle: files.nextHandle,
        readOnly: files.readOnly,
        open: files.open.map(([handle, file]): [number, string, number] => [handle, file.name, file.position]).sort(byNumber),
        written: Object.fromEntries(changed.map(([name, data]) => [name, encode(data)])),
        memoryStart: memory.start,
        blocks: memory.blocks.map(([seg, size]): [number, number] => [seg, size]).sort(byNumber),
        emsFrame: encode(ram.readCopy(FRAME, FRAME_SIZE)),
        emsHandles: handles.map(([handle, pages]): [number, string[]] => [handle, pages.map((page) => encode(page.data))]).sort(byNumber),
        emsMapped: mapped.map((m) => m && [m[0], m[1]]),
    };
}
