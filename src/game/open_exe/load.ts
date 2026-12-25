import { FUNCTIONS, SIGNATURES } from "../gen/farfuncs.ts";
import { OPEN_LIBRARY } from "../gen/open_library.ts";
import { assets } from "../machine/assets.ts";
import { dos } from "../machine/dos.ts";
import { dosMemory } from "../machine/dosmem.ts";
import { ems } from "../machine/ems.ts";
import type { Functions } from "../machine/far_call.ts";
import { loadMzResources } from "../machine/mz.ts";
import { type ProgramPlace, runProgram } from "../machine/programs.ts";
import { u16 } from "../x86/int.ts";

const OWN = "OPEN:";

/**
 * OPEN.EXE's ported functions by their address in it: its own (`@addr OPEN:0000:5202`) and its copies of MAIN.EXE's library functions, which
 * run MAIN's port.
 */
export const OPEN_FUNCTIONS: Functions = Object.fromEntries([
    ...Object.entries(OPEN_LIBRARY).flatMap(([open, main]) => (FUNCTIONS[main] ? [[open, FUNCTIONS[main]]] : [])),
    ...Object.entries(FUNCTIONS).flatMap(([addr, f]) => (addr.startsWith(OWN) ? [[addr.slice(OWN.length), f]] : [])),
]);

/** The parameter types of OPEN_FUNCTIONS, for the comparison tests. */
export const OPEN_SIGNATURES: typeof SIGNATURES = Object.fromEntries([
    ...Object.entries(OPEN_LIBRARY).flatMap(([open, main]) => (SIGNATURES[main] ? [[open, SIGNATURES[main]]] : [])),
    ...Object.entries(SIGNATURES).flatMap(([addr, s]) => (addr.startsWith(OWN) ? [[addr.slice(OWN.length), s]] : [])),
]);

/** OPEN.EXE, where its DGROUP is. */
export const openPlace = (dgroup: number): ProgramPlace => ({ name: "OPEN", dgroup, functions: OPEN_FUNCTIONS });

/** Load OPEN.EXE and let it run. It starts without open files and memory blocks. */
export function loadOpenResources(exe: Uint8Array): ProgramPlace {
    const program = loadMzResources(exe);
    const place = openPlace(program.dgroup);
    runProgram(place);
    dos.closeAll();
    dosMemory.reset(u16(program.dgroup + 0x1000)); // the C startup code keeps 64 KB for DGROUP and gives back the rest
    ems.install();
    assets.clear();
    return place;
}
