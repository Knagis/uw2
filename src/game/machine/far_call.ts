// Calls through the far pointers that the original keeps in its data: who draws a menu, what a button or a building does. The pointers
// stay what they are; here their address leads to the ported function.
import { type u16, u32 } from "../x86/int.ts";
import { not_ported, stand_in_for } from "./exit.ts";
import { LOAD_SEG } from "./mz.ts";

export type Functions = Readonly<Record<string, (...args: never[]) => unknown>>;

/**
 * gen/farfuncs.ts. It imports every ported function, so the ported functions can't import it: whoever loads the program brings it.
 * @unsaved always the same for a program
 */
let functions: Functions = {};
export function setFunctions(all: Functions): void {
    functions = all;
}

const hex = (n: number): string => n.toString(16).toUpperCase().padStart(4, "0");

/** The address as in our notes and the `@addr` tags: "0FC4:3CA6". */
export const farAddress = (pointer: u32): string => `${hex((pointer >>> 16) - LOAD_SEG)}:${hex(pointer & 0xFFFF)}`;

/** Is the function at this address ported? */
export const is_ported = (pointer: u32): boolean => functions[farAddress(pointer)] !== undefined;

/** Calls the function at this address, e.g. `call_far(place.draw)`. T is what it returns. */
export function call_far<T = void>(pointer: u32, ...args: readonly unknown[]): T {
    const addr = farAddress(pointer);
    const f = functions[addr] ?? (() => not_ported(addr, "a function in a table"));
    return (stand_in_for(addr, args as number[]) ?? f(...args as never[])) as T;
}

/** The same for an entry of a table of handlers (FarHandler): `call_handler(g.building_handlers(building))`. */
export function call_handler<T = void>(handler: { readonly seg: u16; readonly off: u16 }, ...args: readonly unknown[]): T {
    return call_far<T>(u32((handler.seg << 16) | handler.off), ...args);
}
