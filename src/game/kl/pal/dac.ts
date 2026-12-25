// Writing to the palette.
import { gfxTrace } from "../../machine/gfx_trace.ts";
import { host, Io } from "../../machine/host.ts";
import { dac } from "../../machine/vga.ts";
import { type u16, u8 } from "../../x86/int.ts";

/** Sets one of the 16 colours. `color` is 0x0GRB: 4 bits each for green, red and blue. @addr 0000:15DA */
export function vga_set_dac_color(index: u16, color: u16): void {
    for (let i = 0; i < 4; i++) {
        host.io(Io.retrace); // the answer isn't used
    }
    const level = (shift: 0 | 4 | 8): u8 => u8(((color >> shift) & 15) * 4);
    const [red, green, blue] = [level(4), level(8), level(0)];
    gfxTrace?.({ kind: "dacWrite", index: index & 15, red, green, blue });
    dac.setColor(index & 15, red, green, blue);
}
