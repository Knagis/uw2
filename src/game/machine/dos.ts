// DOS's files (INT 21h 3Ch-42h). All files are in memory; what the game writes goes to a copy, and `onSaved` reports it.
// Drive letters and folders don't count, and neither does upper or lower case. Handle numbers are the test emulator's: 5 for the
// first file, then always the next one, also when others have been closed (real DOS uses the lowest free number).
import { type s32, u16, type u32, type u8 } from "../x86/int.ts";
import { assets } from "./assets.ts";
import { ram } from "./mem.ts";

const FIRST_HANDLE = 5; // 0..4 are keyboard, screen, ...
const LAST_HANDLE = 0x7FFF; // positive, also as a signed number

interface OpenFile {
    readonly name: string;
    position: u32;
    /** Written to since it was opened. */
    changed: boolean;
}

/** Plain data: everything about the files that a saved session needs. */
export interface DosState {
    readonly nextHandle: u16;
    readonly readOnly: boolean;
    readonly open: readonly (readonly [u16, Readonly<OpenFile>])[];
    /** The files the game has created or written to, with their contents. */
    readonly written: readonly (readonly [string, Uint8Array])[];
}

/** "C:graph.dat" -> "GRAPH.DAT" */
const plainName = (path: string): string => path.slice(Math.max(path.lastIndexOf(":"), path.lastIndexOf("\\"), path.lastIndexOf("/")) + 1).toUpperCase();

/** Methods return undefined where DOS reports an error (carry flag set). */
class Dos {
    /** The current drive, C:. */
    public readonly drive: u8 = 2;
    /** Called when the game closes a file that it has written to, with a copy of all its contents. */
    public onSaved: ((name: string, data: Uint8Array) => void) | null = null;
    /** Like a CD-ROM: no new files. */
    public readOnly = false;

    #shipped = new Map<string, Uint8Array>();
    #written = new Map<string, Uint8Array>();
    #open = new Map<u16, OpenFile>();
    #nextHandle: u16 = FIRST_HANDLE;

    /** The files on the disk: the game's, and the save file if there is one. They are never changed. */
    public attach(files: Iterable<readonly [name: string, data: Uint8Array]>): void {
        this.#shipped = new Map([...files].map(([name, data]) => [plainName(name), data]));
        this.#written.clear();
        this.closeAll();
    }

    /** A program has ended or starts: no open files, and handles start again at 5. */
    public closeAll(): void {
        this.#open.clear();
        this.#nextHandle = FIRST_HANDLE;
    }

    /** The only place that looks up a file's contents, so replacement files can come in here (docs/port/limits.md section 3). */
    #find(name: string): Uint8Array | undefined {
        return this.#written.get(name) ?? this.#shipped.get(name);
    }

    /** All of a file as it is now. Nobody may change that, and the game's own writing doesn't either: it goes to a new copy. */
    public contents(name: string): Uint8Array | undefined {
        return this.#find(name);
    }

    /** The file has these contents from now on, as if the disk had been exchanged. The caller mustn't change them any more. */
    public replace(name: string, data: Uint8Array): void {
        this.#shipped.set(name, data);
        this.#written.delete(name);
    }

    /**
     * DOS takes the lowest free number. Here they count up, as in the test emulator, so that nobody uses a closed file without being noticed. After the last one it's the
     * turn of the first ones again: the game keeps some handles in 16 bits.
     */
    #newHandle(name: string): u16 {
        while (this.#open.has(this.#nextHandle)) {
            this.#countHandle();
        }
        const handle = this.#nextHandle;
        this.#open.set(handle, { name, position: 0, changed: false });
        this.#countHandle();
        return handle;
    }
    #countHandle(): void {
        this.#nextHandle = this.#nextHandle === LAST_HANDLE ? FIRST_HANDLE : u16(this.#nextHandle + 1);
    }

    /** INT 21h AH=3Dh. Without the mode (read, write, both): real DOS enforces it, the test emulator doesn't either. */
    public open(path: string): u16 | undefined {
        const name = plainName(path);
        return this.#find(name) && this.#newHandle(name);
    }

    /** INT 21h AH=3Ch: a new, empty file. An existing one loses its contents. */
    public create(path: string): u16 | undefined {
        if (this.readOnly) {
            return undefined;
        }
        const name = plainName(path);
        this.#written.set(name, new Uint8Array(0));
        const handle = this.#newHandle(name);
        this.#open.get(handle)!.changed = true;
        return handle;
    }

    /** INT 21h AH=3Eh */
    public close(handle: u16): true | undefined {
        const file = this.#open.get(handle);
        if (!file) {
            return undefined;
        }
        this.#open.delete(handle);
        if (file.changed) {
            this.onSaved?.(file.name, this.#find(file.name)!.slice());
        }
        return true;
    }

    /** INT 21h AH=3Fh. Returns how many bytes there were, fewer than `count` at the end of the file. */
    public read(handle: u16, seg: u16, off: u16, count: u16): u16 | undefined {
        const file = this.#open.get(handle);
        if (!file) {
            return undefined;
        }
        const data = this.#find(file.name)!.subarray(file.position, file.position + count);
        ram.write((seg << 4) + off, data);
        assets.loaded(seg + (off >> 4), off & 15, data.length, { kind: "file", file: file.name }, file.position);
        file.position += data.length;
        return data.length;
    }

    /** INT 21h AH=40h. The file grows if necessary. */
    public write(handle: u16, seg: u16, off: u16, count: u16): u16 | undefined {
        const file = this.#open.get(handle);
        if (!file) {
            return undefined;
        }
        const old = this.#find(file.name)!;
        let data = this.#written.get(file.name);
        if (!data || !file.changed || file.position + count > data.length) {
            data = new Uint8Array(Math.max(old.length, file.position + count));
            data.set(old);
            this.#written.set(file.name, data);
        }
        data.set(ram.readCopy((seg << 4) + off, count), file.position);
        file.position += count;
        file.changed = true;
        return count;
    }

    /** INT 21h AH=42h. whence: 0 = from the start, 1 = from here, 2 = from the end. Returns the new position, which may be past the end. */
    public seek(handle: u16, distance: s32, whence: u8): u32 | undefined {
        const file = this.#open.get(handle);
        if (!file || whence > 2) {
            return undefined;
        }
        const from = [0, file.position, this.#find(file.name)!.length][whence]!;
        file.position = (from + distance) >>> 0;
        return file.position;
    }

    /** All of an open file as it is now, as contents(). No function of DOS. */
    public contentsOf(handle: u16): Uint8Array | undefined {
        const file = this.#open.get(handle);
        return file && this.#find(file.name);
    }

    /** From this position on an open file has exactly these bytes, so it can also become shorter; where the next read or write goes stays. DOS does that with several writes, one of them of 0 bytes. */
    public endWith(handle: u16, position: number, end: Uint8Array): void {
        const file = this.#open.get(handle)!;
        const data = new Uint8Array(position + end.length);
        data.set(this.#find(file.name)!.subarray(0, position));
        data.set(end, position);
        this.#written.set(file.name, data);
        file.changed = true;
    }

    /** Which file this is: "KAO.LZW". */
    public nameOf(handle: u16): string {
        return this.#open.get(handle)?.name ?? "?";
    }

    public save(): DosState {
        return {
            nextHandle: this.#nextHandle,
            readOnly: this.readOnly,
            open: [...this.#open].map(([handle, file]) => [handle, { ...file }]),
            written: [...this.#written].map(([name, data]) => [name, data.slice()]),
        };
    }
    public restore(state: DosState): void {
        this.#nextHandle = state.nextHandle;
        this.readOnly = state.readOnly;
        this.#open = new Map(state.open.map(([handle, file]) => [handle, { ...file }]));
        this.#written = new Map(state.written.map(([name, data]) => [name, data.slice()]));
    }
}

export const dos = new Dos();
