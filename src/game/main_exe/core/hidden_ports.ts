// Option `hidden_ports_unmentioned`: nobody names a port that the hero's story hides (port_t.flags 0x20) while it is hidden: Sakai and Nagasaki for Joao
// and Ernst, Changan for Ernst (decomp repo, docs/re/core.md section 5, "Japan hidden by the stories").
import type { PortId } from "../../gen/ids.ts";
import { PORT_SUPPLY_FIRST } from "../../gen/limits.ts";
import { type u16, u8 } from "../../x86/int.ts";
import { opt } from "../options.ts";
import { port_ptr } from "./tables.ts";

/** port_t.flags: the hero's story hides the port; the lookouts never see it. */
const HIDDEN = 0x20;

/** Does the hero's story hide this port now, one of the 100 with a Market? What the port adds to the game never names it, with or without the option. */
export const is_hidden = (port: PortId): boolean => (port_ptr(port).flags & HIDDEN) !== 0;

/** Option `hidden_ports_unmentioned`: is this one of the 100 ports, and does the hero's story hide it now? Without the option: never. */
export function is_unmentioned(port: u16): boolean {
    return opt.hidden_ports_unmentioned && port < PORT_SUPPLY_FIRST && is_hidden(u8(port));
}

/**
 * Option `hidden_ports_unmentioned`: `port`, or if the story hides it, the next one in this direction that it doesn't hide. Past the end of the 100 ports it turns back, and
 * it never stops at `not`. The hidden ones are the last three, so in fact it goes down from them.
 */
export function mentioned_from(port: PortId, up: boolean, not?: PortId): PortId {
    let next = port;
    let step = up ? 1 : -1;
    for (let tries = 0; tries < 2 * PORT_SUPPLY_FIRST && (is_unmentioned(next) || next === not); tries++) {
        if (next + step < 0 || next + step >= PORT_SUPPLY_FIRST) {
            step = -step;
        }
        next = u8(next + step);
    }
    return next;
}
