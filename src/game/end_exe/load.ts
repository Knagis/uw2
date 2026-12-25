import { FUNCTIONS, SIGNATURES } from "../gen/farfuncs.ts";
import { END_LIBRARY } from "../gen/end_library.ts";
import { assets } from "../machine/assets.ts";
import { dos } from "../machine/dos.ts";
import { dosMemory } from "../machine/dosmem.ts";
import { ems } from "../machine/ems.ts";
import type { Functions } from "../machine/far_call.ts";
import { loadMzResources } from "../machine/mz.ts";
import { type ProgramPlace, runProgram } from "../machine/programs.ts";
import { u16 } from "../x86/int.ts";

const OWN = "END:";

/**
 * END.EXE's ported functions by their address in it: its own (`@addr END:0000:01A8`) and its copies of MAIN.EXE's library functions and of OPEN.EXE's,
 * which run their port.
 */
export const END_FUNCTIONS: Functions = Object.fromEntries([
    ...Object.entries(END_LIBRARY).flatMap(([end, other]) => (FUNCTIONS[other] ? [[end, FUNCTIONS[other]]] : [])),
    ...Object.entries(FUNCTIONS).flatMap(([addr, f]) => (addr.startsWith(OWN) ? [[addr.slice(OWN.length), f]] : [])),
]);

/** The parameter types of END_FUNCTIONS, for the comparison tests. */
export const END_SIGNATURES: typeof SIGNATURES = Object.fromEntries([
    ...Object.entries(END_LIBRARY).flatMap(([end, other]) => (SIGNATURES[other] ? [[end, SIGNATURES[other]]] : [])),
    ...Object.entries(SIGNATURES).flatMap(([addr, s]) => (addr.startsWith(OWN) ? [[addr.slice(OWN.length), s]] : [])),
]);

/** END.EXE, where its DGROUP is. */
export const endPlace = (dgroup: number): ProgramPlace => ({ name: "END", dgroup, functions: END_FUNCTIONS });

/** Load END.EXE and let it run. It starts without open files and memory blocks. */
export function loadEndResources(exe: Uint8Array): ProgramPlace {
    const program = loadMzResources(exe);
    const place = endPlace(program.dgroup);
    runProgram(place);
    dos.closeAll();
    dosMemory.reset(u16(program.dgroup + 0x1000)); // the C startup code keeps 64 KB for DGROUP and gives back the rest
    ems.install();
    assets.clear();
    return place;
}
