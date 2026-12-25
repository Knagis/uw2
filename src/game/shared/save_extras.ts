// What the port's options have to keep of a saved game and the original has no place for: a block of our own in KOUKAI2.DAT, behind the ten slots (decomp repo, docs/port/market_purse.md). The original
// reads and writes only its slots, so the block stays when it uses the file. It is a line of text with our name and the block's version, and then JSON:
//     UW2-PORT 1
//     {"4":{"slot":2166136261,"market_purse":{...}}}
// for each slot, as the player counts them, a checksum of the slot, and by the name of the option what that option keeps. An option puts its own version into its part.

/** Every version of the block begins like this. */
const NAME = "UW2-PORT ";
const HEAD = `${NAME}1\n`;

/** By the option's name. What is in there comes from a file that anybody may have changed. */
export type SlotExtras = Readonly<Record<string, unknown>>;
/** `slot`: the checksum of the slot with which it was written. */
type Entry = SlotExtras & { readonly slot: number };
/** By the slot's number, from 1. */
export type Extras = Readonly<Record<string, Entry>>;

const begins_with = (block: Uint8Array, text: string): boolean => block.length >= text.length && [...text].every((char, i) => block[i] === char.charCodeAt(0));

/** Is this such a block, perhaps one of a later version? */
export const isExtras = (block: Uint8Array): boolean => begins_with(block, NAME);

/** FNV-1a, so that a slot which the DOS game has written since then is noticed. */
export function checksum(slot: Uint8Array): number {
    let sum = 0x811C9DC5;
    for (const byte of slot) {
        sum = Math.imul(sum ^ byte, 0x01000193);
    }
    return sum >>> 0;
}

export const is_object = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value);

/** What is in the block. Undefined: it isn't ours, or belongs to a later version, and must stay as it is. */
export function readExtras(block: Uint8Array): Extras | undefined {
    if (block.length === 0) {
        return {};
    }
    if (!begins_with(block, HEAD)) {
        return undefined;
    }
    try {
        const all: unknown = JSON.parse(new TextDecoder().decode(block.subarray(HEAD.length)));
        return is_object(all) ? Object.fromEntries(Object.entries(all).filter((entry): entry is [string, Entry] => is_object(entry[1]) && typeof entry[1].slot === "number")) : {};
    } catch {
        return {}; // damaged
    }
}

/** Nothing at all if there is nothing to keep. */
export const writeExtras = (extras: Extras): Uint8Array => new TextEncoder().encode(Object.keys(extras).length > 0 ? HEAD + JSON.stringify(extras) : "");
