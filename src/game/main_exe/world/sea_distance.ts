// How far it is by sea to each port, around Africa and South America and across the Pacific, for the bookkeeper's advice (port/port_advice.ts). Not the original's: that one has a net of navigation points
// for the routes of the fleets (navigation.ts), whose ways are often twice as long as they have to be. This is a search over a coarse chart of the seas, gen/sea_cells.ts, which takes some 5 ms.
import { G, g } from "../../gen/globals.ts";
import type { PortId } from "../../gen/ids.ts";
import { ID_NONE, PORT_SUPPLY_FIRST } from "../../gen/limits.ts";
import { CELL, CELL_COLUMNS, CELL_ROWS, ROADS, SEA_CELLS } from "../../gen/sea_cells.ts";
import { ds } from "../../machine/mem.ts";
import { idiv16, imul16, mul16, s16, s32, u16, u8 } from "../../x86/int.ts";
import { is_hidden } from "../core/hidden_ports.ts";
import { port_ptr } from "../core/tables.ts";
import type { Place } from "./fleets.ts";

/** There is no way. */
export const NO_WAY: u16 = 0xFFFF;
/** Places beside a port from which a fleet can enter it. */
const PLACES_BESIDE = 12;

/** A chart with a 0 or a 1 for each cell, from how many of both kinds follow each other, beginning with 0. In base64. */
export function chart_from(runs: string): Uint8Array {
    const cells = new Uint8Array(mul16(CELL_COLUMNS, CELL_ROWS)), bytes = atob(runs);
    let [at, kind]: [s32, u8] = [0, 0];
    for (let i = 0; i < bytes.length; i++) {
        const end = s32(at + bytes.charCodeAt(i));
        cells.fill(kind, at, end);
        [at, kind] = [end, u8(1 - kind)];
    }
    return cells;
}
/** 1 where there is sea, cell by cell. @unsaved it never changes */
let sea: Uint8Array | undefined;
export const sea_cells = (): Uint8Array => sea ??= chart_from(SEA_CELLS);

export interface Cell {
    readonly column: s16;
    readonly row: s16;
}
export const number_of = ({ column, row }: Cell): s32 => s32(imul16(row, CELL_COLUMNS) + column);
/** The world is round: behind the last column comes the first. */
const around = (column: s16): s16 => s16(column < 0 ? column + CELL_COLUMNS : column >= CELL_COLUMNS ? column - CELL_COLUMNS : column);
export const cell_of = (x: s16, y: s16): Cell => ({ column: around(s16(idiv16(s16(x + CELL), CELL) - 1)), row: idiv16(y, CELL) });

/** Where a fleet can lie beside this port. */
export function cells_beside(port: PortId): Cell[] {
    const { x, y } = port_ptr(port);
    return Array.from({ length: PLACES_BESIDE }, (_, i) => cell_of(s16(x - ds.rds8(G.port_adjacent_offsets + 2 * i)), s16(y - ds.rds8(G.port_adjacent_offsets + 2 * i + 1))))
        .filter((cell) => sea_cells()[number_of(cell)] === 1);
}

const NEIGHBOURS = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]] as const;
const neighbours_of = ({ column, row }: Cell): Cell[] => NEIGHBOURS.map(([dx, dy]) => ({ column: around(s16(column + dx)), row: s16(row + dy) }));

/** How far it is by sea, in cells of the chart, straight or diagonal. Or NO_WAY. */
export interface Ways {
    /** To each of the ports with a Market. */
    readonly to_ports: readonly u16[];
    /** To a fleet, e.g. */
    to(place: Place): u16;
}

/** How far each cell is from the nearest of these. The search ends when it comes to one that is `wanted`. */
function search(edge: Cell[], wanted: (at: s32) => boolean = () => false): Uint16Array {
    const free = sea_cells(), way = new Uint16Array(free.length).fill(NO_WAY);
    for (const cell of edge) {
        way[number_of(cell)] = 0;
    }
    for (let far: u16 = 1; edge.length > 0; far++) {
        const next: Cell[] = [];
        for (const here of edge) {
            if (wanted(number_of(here))) {
                return way;
            }
            for (const [dx, dy] of NEIGHBOURS) {
                const cell: Cell = { column: around(s16(here.column + dx)), row: s16(here.row + dy) }, at = number_of(cell);
                if (free[at] === 1 && way[at] === NO_WAY) { // beyond the first and the last row there is nothing
                    way[at] = far;
                    next.push(cell);
                }
            }
        }
        edge = next;
    }
    return way;
}

/** The shortest of the ways to these cells. */
const shortest_of = (way: Uint16Array, cells: readonly Cell[]): u16 => u16(Math.min(NO_WAY, ...cells.map((cell) => way[number_of(cell)] ?? NO_WAY)));
function to_all_ports(way: Uint16Array): u16[] {
    const to_ports: u16[] = [];
    for (let port: PortId = 0; port < PORT_SUPPLY_FIRST; port++) {
        to_ports.push(shortest_of(way, cells_beside(port)));
    }
    return to_ports;
}

/** From the port in which the hero is, or from his fleet. */
export function ways_by_sea(): Ways {
    const way = search(g.cur_port === ID_NONE ? [cell_of(s16(g.hero_fleet.x), s16(g.hero_fleet.y))] : cells_beside(g.cur_port));
    return {
        to_ports: to_all_ports(way),
        to({ x, y }) {
            const { column, row } = cell_of(s16(x), s16(y)), here = way[number_of({ column, row })]!;
            return here !== NO_WAY ? here : shortest_of(way, neighbours_of({ column, row })); // close to the coast the chart has no sea
        },
    };
}
export const ways_to_ports = (): readonly u16[] => ways_by_sea().to_ports;
/** From another port to each port with a Market. */
export const ways_from = (port: PortId): readonly u16[] => to_all_ports(search(cells_beside(port)));

/** The port that is nearest by sea to this place there, but none that the hero's story hides. */
export function nearest_by_sea({ x, y }: Place): PortId {
    const ports = new Map<s32, PortId>();
    for (let port: PortId = 0; port < PORT_SUPPLY_FIRST; port++) {
        if (!is_hidden(port)) {
            for (const cell of cells_beside(port)) {
                ports.set(number_of(cell), port);
            }
        }
    }
    let nearest: PortId = 0;
    search([cell_of(s16(x), s16(y))], (at) => {
        nearest = ports.get(at) ?? nearest;
        return ports.has(at);
    });
    return nearest;
}

/** A port and how far it is by sea, in cells of the chart. */
export interface PortNear {
    readonly port: PortId;
    readonly way: u16;
}
/** The ports from this place on a coast, the nearest first; none that the hero's story hides, nor one to which there is no way. */
export function ports_by_way({ x, y }: Place): PortNear[] {
    const here = cell_of(s16(x), s16(y));
    const way = search([here, ...neighbours_of(here)].filter((cell) => sea_cells()[number_of(cell)] === 1));
    const ports: PortNear[] = [];
    for (let port: PortId = 0; port < PORT_SUPPLY_FIRST; port++) {
        const nearest = u16(Math.min(NO_WAY, ...cells_beside(port).map((cell) => way[number_of(cell)]!)));
        if (nearest !== NO_WAY && !is_hidden(port)) {
            ports.push({ port, way: nearest });
        }
    }
    return ports.sort((a, b) => a.way - b.way || a.port - b.port);
}

/** A place in the open sea near this port, always the same, where a fleet can lie in wait. */
export function roads_of(port: PortId): Place {
    const [x, y] = ROADS[port]!;
    return { x: u16(x), y: u16(y) };
}
