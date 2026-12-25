// KOEI.COM's service INT 65h (decomp repo, docs/re/open_end.md section 1): a name of 21 bytes and six words that MAIN.EXE leaves for END.EXE when
// a story has ended. The port calls it directly, with the same words.
import { type u16, u8 } from "../x86/int.ts";
import { ram } from "./mem.ts";

/** Plain data. */
export interface LauncherState {
    readonly name: Uint8Array;
    readonly words: readonly u16[];
}

const NAME_SIZE = 21, WORDS = 6;
/** Where AH=02 puts the name: KOEI.COM has it at CS:01EC; the test emulator, and so the port, at F000:E200 in the BIOS. */
const NAME_AT = { seg: 0xF000 as u16, off: 0xE200 as u16 };

class Launcher {
    readonly #name = new Uint8Array(NAME_SIZE);
    readonly #words: u16[] = new Array<u16>(WORDS).fill(0);

    /**
     * INT 65h. AH 00: AX = 0. 01: the 21 bytes at CX:BX become the name. 02: CX:BX = where the name is, AX = BX. 03 to 08 with AL 0: word AH - 3 = BX; with AL
     * not 0: AX = that word. Others change nothing. Returns AX, BX and CX afterwards.
     */
    public int65(ax: u16, bx: u16, cx: u16): readonly [u16, u16, u16] {
        const ah = ax >> 8, al = u8(ax);
        if (ah === 0x00) {
            return [0, bx, cx]; // the word at CS:01E6, which nothing writes
        }
        if (ah === 0x01) {
            for (let i = 0; i < NAME_SIZE; i++) {
                this.#name[i] = ram.rd8(cx, bx + i);
            }
        } else if (ah === 0x02) {
            ram.write(NAME_AT.seg * 16 + NAME_AT.off, this.#name);
            return [bx, NAME_AT.off, NAME_AT.seg];
        } else if (ah >= 0x03 && ah < 0x03 + WORDS) {
            if (al === 0) {
                this.#words[ah - 3] = bx;
            } else {
                return [this.#words[ah - 3]!, bx, cx];
            }
        }
        return [ax, bx, cx];
    }

    /** What MAIN.EXE has left there, for the comparison tests. */
    public save(): LauncherState {
        return { name: this.#name.slice(), words: [...this.#words] };
    }

    /** For the comparison tests and unit tests, which start END.EXE without MAIN.EXE before it. */
    public restore({ name, words }: LauncherState): void {
        this.#name.set(name.subarray(0, NAME_SIZE));
        words.slice(0, WORDS).forEach((word, i) => {
            this.#words[i] = word;
        });
    }
}

/** @unsaved set only from the end of a story until END.EXE has read it, where the game takes no snapshot */
export const launcher = new Launcher();
