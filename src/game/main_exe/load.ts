import { FUNCTIONS } from "../gen/farfuncs.ts";
import { assets } from "../machine/assets.ts";
import { dos } from "../machine/dos.ts";
import { dosMemory } from "../machine/dosmem.ts";
import { ems } from "../machine/ems.ts";
import { loadMzResources } from "../machine/mz.ts";
import { type ProgramPlace, runProgram } from "../machine/programs.ts";
import { onStateImage } from "../machine/state_image.ts";
import { u16 } from "../x86/int.ts";

/** MAIN.EXE, where its DGROUP is. */
export const mainPlace = (dgroup: number): ProgramPlace => ({ name: "MAIN", dgroup, functions: FUNCTIONS });

/** Load MAIN.EXE and let it run. It starts without open files and memory blocks. */
export function loadMainResources(exe: Uint8Array): ProgramPlace {
    const program = loadMzResources(exe);
    const place = mainPlace(program.dgroup);
    runProgram(place);
    dos.closeAll();
    dosMemory.reset(u16(program.dgroup + 0x1000)); // the C startup code keeps 64 KB for DGROUP and gives back the rest
    ems.install();
    assets.clear();
    onStateImage("exe");
    return place;
}
