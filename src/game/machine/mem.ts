// The PC's memory as the game sees it: 1 MB + 64 KB in one shared buffer, and DGROUP (`ds`) as a 64 KB window of it.
// Addresses inside are the original's, so any part can be compared byte for byte with the original running in the
// emulator. Offsets wrap at 64 KB like 16-bit pointers; nothing is bounds-checked (semantics.md R8).
import { s16, s32, s8, u16, u32, u8 } from "../x86/int.ts";

export const RAM_SIZE = 0x110000;

// Every access goes through here, thousands in each tick. A private getter in place of `this.#memory ?? ...` would take two to three times as long.
function no_program(): never {
    throw new Error("game memory used before a program was loaded (see loadMainResources)");
}
function no_ram(): never {
    throw new Error("the PC has no memory yet (see ram.attach)");
}

/**
 * One 64 KB segment. Little-endian; a store keeps the low bits of the value, like a register would. It has no memory until
 * attach() gives it some, and using it before that throws.
 */
export class Seg {
    #memory: Uint8Array | undefined;
    #number: u16 = 0;

    /** Use these 64 KB from now on; `number` is their segment number. Everyone who holds this segment sees the new memory. */
    public attach(memory: Uint8Array, number: u16): void {
        if (memory.length !== 0x10000) {
            throw new Error(`a segment has 64 KB, not ${memory.length} bytes`);
        }
        this.#memory = memory;
        this.#number = number;
    }

    /** The segment number, for a far pointer to something in here. */
    public get number(): u16 {
        return this.#memory ? this.#number : no_program();
    }

    /** Forget the memory; using the segment throws again. */
    public detach(): void {
        this.#memory = undefined;
    }

    public rd8(p: number): u8 {
        return (this.#memory ?? no_program())[p & 0xFFFF] as u8;
    }
    public rds8(p: number): s8 {
        return (((this.#memory ?? no_program())[p & 0xFFFF]! << 24) >> 24) as s8;
    }
    public rd16(p: number): u16 {
        const b = (this.#memory ?? no_program());
        return (b[p & 0xFFFF]! | (b[(p + 1) & 0xFFFF]! << 8)) as u16;
    }
    public rds16(p: number): s16 {
        return ((this.rd16(p) << 16) >> 16) as s16;
    }
    public rd32(p: number): u32 {
        return ((this.rd16(p) | (this.rd16(p + 2) << 16)) >>> 0) as u32;
    }
    public rds32(p: number): s32 {
        return (this.rd16(p) | (this.rd16(p + 2) << 16)) as s32;
    }
    public wr8(p: number, v: u8 | s8): void {
        (this.#memory ?? no_program())[p & 0xFFFF] = v;
    }
    public wr16(p: number, v: u16 | s16): void {
        const b = (this.#memory ?? no_program());
        b[p & 0xFFFF] = v;
        b[(p + 1) & 0xFFFF] = v >> 8;
    }
    public wr32(p: number, v: u32 | s32): void {
        this.wr16(p, v & 0xFFFF);
        this.wr16(p + 2, v >>> 16);
    }

    /** A copy of `size` bytes: it doesn't change with the game's memory, and changing it doesn't change the game. */
    public readCopy(p: number, size: number): Uint8Array {
        return (this.#memory ?? no_program()).slice(p, p + size);
    }

    /** Copy these bytes into the segment. */
    public write(p: number, data: Uint8Array): void {
        (this.#memory ?? no_program()).set(data, p);
    }
}

/**
 * DGROUP: the data segment of the running program (MAIN, OPEN and END each have their own; loading one attaches it).
 * @unsaved it shows a part of `ram`
 */
export const ds = new Seg();

/** All of the PC's memory, for far pointers and for loading. Like a segment, it throws until it has some. */
class Ram {
    #memory: Uint8Array | undefined;

    /** Use this buffer (the Worker passes a SharedArrayBuffer, so the page can inspect it). A program must be loaded again. */
    public attach(buffer: ArrayBufferLike): void {
        if (buffer.byteLength !== RAM_SIZE) {
            throw new Error(`the PC has ${RAM_SIZE} bytes of memory, not ${buffer.byteLength}`);
        }
        this.#memory = new Uint8Array(buffer);
        ds.detach();
    }

    /** Let `target` show the 64 KB that start at this segment number. */
    public attachSegment(target: Seg, seg: number): void {
        target.attach((this.#memory ?? no_ram()).subarray(seg << 4, (seg << 4) + 0x10000), seg);
    }

    // Far pointers: segment and offset. The offset wraps at 64 KB, as in the original.
    public rd8(seg: u16, p: number): u8 {
        return (this.#memory ?? no_ram())[(seg << 4) + (p & 0xFFFF)] as u8;
    }
    public rd16(seg: u16, p: number): u16 {
        return (this.rd8(seg, p) | (this.rd8(seg, p + 1) << 8)) as u16;
    }
    public wr8(seg: u16, p: number, v: u8 | s8): void {
        (this.#memory ?? no_ram())[(seg << 4) + (p & 0xFFFF)] = v;
    }
    public wr16(seg: u16, p: number, v: u16 | s16): void {
        this.wr8(seg, p, v & 0xFF);
        this.wr8(seg, p + 1, (v >> 8) & 0xFF);
    }

    /** A copy of `size` bytes from this linear address: it doesn't change with the game's memory, nor the other way round. */
    public readCopy(at: number, size: number): Uint8Array {
        return (this.#memory ?? no_ram()).slice(at, at + size);
    }

    /** Copy these bytes into memory. */
    public write(at: number, data: Uint8Array): void {
        (this.#memory ?? no_ram()).set(data, at);
    }
}

export const ram = new Ram();
