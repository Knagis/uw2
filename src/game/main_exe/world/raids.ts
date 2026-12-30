// Option `livelier_seas` (decomp repo, docs/port/livelier_seas.md): the two strong pirates of Tunis by turns sail to a port in a part of the world that has no pirates, and hunt around it. After one fight, or some weeks in
// vain, each sails home, and then the other one leaves.
import type { FleetId, PortId } from "../../gen/ids.ts";
import { PORT_ECONOMY } from "../../gen/limits.ts";
import type { Fleet } from "../../gen/types.ts";
import { rand_n } from "../../kl/math.ts";
import { RAIDS } from "../../shared/rules.ts";
import { u16, u8 } from "../../x86/int.ts";
import { is_hidden } from "../core/hidden_ports.ts";
import { port_economy_ptr } from "../core/tables.ts";
import { fleet_careers, RaidStage } from "./fleet_careers.ts";

const raiders: readonly FleetId[] = RAIDS.fleets;
const one_of = <T>(all: readonly T[]): T | undefined => all[rand_n(u16(all.length))];

/** He is at home and gets something to do: is it his turn to leave for a raid? Then it's to this port. */
export function begins_raid(id: FleetId): PortId | undefined {
    const { raided_last } = fleet_careers.of(id);
    if (!raiders.includes(id) || raided_last || raiders.some((other) => fleet_careers.of(other).raid !== null)) {
        return undefined;
    }
    const region = one_of(RAIDS.regions), ports = Array.from({ length: PORT_ECONOMY.count }, (_, port) => u8(port));
    const port = one_of(ports.filter((one) => port_economy_ptr(one).region === region && !is_hidden(one)));
    if (port !== undefined) {
        for (const other of raiders) {
            fleet_careers.change(other, { raided_last: other === id });
        }
        fleet_careers.change(id, { raid: { port, stage: RaidStage.out, days: 0 } });
    }
    return port;
}
/** He is where he wanted to go. */
export function begins_to_hunt_there(id: FleetId): void {
    const { raid } = fleet_careers.of(id);
    if (raid) {
        fleet_careers.change(id, { raid: { ...raid, stage: RaidStage.there, days: 0 } });
    }
}
/** Another day on a raid. Who has met nobody for a long time sails home and attacks the first one on his way. */
export function raid_day(id: FleetId): void {
    const { raid } = fleet_careers.of(id);
    if (raid?.stage === RaidStage.there) {
        const days = u8(raid.days + 1), is_over = days >= RAIDS.days;
        fleet_careers.change(id, { raid: { ...raid, days, stage: is_over ? RaidStage.hungry : raid.stage }, ...(is_over && { ahead: [] }) });
    }
}
/** He has had his fight, or something else has sent him home. */
export function raid_ends(id: FleetId): void {
    const { raid } = fleet_careers.of(id);
    if (raid) {
        fleet_careers.change(id, { raid: { ...raid, stage: RaidStage.home } });
    }
}
