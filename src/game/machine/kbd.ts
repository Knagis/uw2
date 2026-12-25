// The BIOS keyboard buffer: the keys pressed but not yet read. A key is scan code << 8 | ASCII.
import type { u16 } from "../x86/int.ts";

/** The BIOS has room for 16 words and keeps one of them free. */
const ROOM = 15;

export class KeyBuffer {
    #keys: u16[] = [];

    /** A key was pressed. When the buffer is full, the key is lost, and this returns false. */
    public press(key: u16): boolean {
        if (this.#keys.length === ROOM) {
            return false;
        }
        this.#keys.push(key);
        return true;
    }

    /** The oldest key, which stays in the buffer. 0 = none. */
    public peek(): u16 {
        return this.#keys[0] ?? 0;
    }

    /** Takes the oldest key out. undefined = none. */
    public take(): u16 | undefined {
        return this.#keys.shift();
    }

    public save(): u16[] {
        return [...this.#keys];
    }
    public restore(keys: readonly u16[]): void {
        this.#keys = [...keys];
    }
}
