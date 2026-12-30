// Which Market sells some goods now, and how far away it is: for the hint about a job (option `job_goods_hint`; decomp repo, docs/port/guild_goods.md).
import { g } from "../../gen/globals.ts";
import type { GoodsId, PortId } from "../../gen/ids.ts";
import { ID_NONE, MARKET_PLACES, PORT_SUPPLY_FIRST } from "../../gen/limits.ts";
import { text_put_space } from "../../kl/text/console.ts";
import { s16, type u16, u8 } from "../../x86/int.ts";
import { is_hidden } from "../core/hidden_ports.ts";
import { agreed_part } from "../core/journal.ts";
import { type OurText, with_our_text } from "../core/our_texts.ts";
import { port_economy_ptr, port_ptr, region_prices_ptr } from "../core/tables.ts";
import { text_format_lat_long } from "../sea/position.ts";
import { dialog_vendor_adds_ours } from "../ui/talk.ts";
import { NO_WAY, ways_to_ports } from "../world/sea_distance.ts";
import { Job, job } from "./job.ts";
import { SOLD_OUT } from "./market_buy.ts";
import { market_goods_category } from "./market_prices.ts";
import { VISITED } from "./port_advice.ts";
import { goods_on_board } from "./ships.ts";

/** So many cells of the chart a fleet makes in a day on a long voyage with an ordinary ship, all its stops included: 30 steps on the map of the world. */
export const CELLS_A_DAY = 10;

/** What the Market of this port asks for the goods at a price level of 100 %, without tax. Undefined: it doesn't sell them now. */
export function base_price_in(port: PortId, goods: GoodsId): u16 | undefined {
    const economy = port_economy_ptr(port), region = region_prices_ptr(economy.price_zone);
    for (let place: u8 = 0; place < MARKET_PLACES && region.goods(place) !== ID_NONE; place++) {
        if (region.goods(place) === goods && region.commerce_need(place) * 10 <= economy.commerce) {
            return region.buy_base(place);
        }
    }
    const is_for_sale = economy.specialty === goods && economy.specialty_need * 10 <= economy.commerce && economy.price_index(market_goods_category(goods)) < SOLD_OUT;
    return is_for_sale ? economy.specialty_price : undefined;
}

export interface Seller {
    readonly port: PortId;
    /** How far it is by sea, in cells of the chart. */
    readonly way: u16;
    /** What it asks at a price level of 100 %, without tax. */
    readonly price: u16;
}

/** The nearest port that sells these goods now and that the hero's story doesn't hide; the hero's own port first. `ways`: see ways_to_ports. `counts`: only these ports, and the hero's own. */
export function nearest_seller(goods: GoodsId, ways: readonly u16[], counts: (port: PortId) => boolean = () => true): Seller | undefined {
    let nearest: Seller | undefined;
    for (let port: PortId = 0; port < PORT_SUPPLY_FIRST; port++) {
        const price = is_hidden(port) || (port !== g.cur_port && !counts(port)) ? undefined : base_price_in(port, goods), way = ways[port]!;
        if (price !== undefined && way !== NO_WAY && (port === g.cur_port || !nearest || way < nearest.way)) {
            nearest = { port, way, price };
            if (port === g.cur_port) {
                return nearest;
            }
        }
    }
    return nearest;
}

/** The names of the parts of the world, by port_economy_t.price_zone. */
const REGIONS: readonly OurText[] = [
    "region_iberia", "region_northern_europe", "region_mediterranean", "region_north_africa", "region_ottoman_empire", "region_west_africa", "region_central_america", "region_south_america",
    "region_east_africa", "region_middle_east", "region_india", "region_southeast_asia", "region_far_east",
];
/** Calls `use` with the address of the name of the part of the world where this port is. */
export const with_region_of = (port: PortId, use: (name: u16) => void): void => with_our_text(REGIONS[port_economy_ptr(port).price_zone]!, use);

const KNOWN = 0x10; // port_t.flags
/** Has the hero seen the port? Else Auto Sail doesn't know it. */
export const is_known = (port: PortId): boolean => (port_ptr(port).flags & KNOWN) !== 0;
const has_been_in = (port: PortId): boolean => (port_ptr(port).flags & VISITED) !== 0;

/** " 18@N 69@W.", after the port's name and "around". */
export function text_put_position_of(port: PortId): void {
    const { x, y } = port_ptr(port);
    text_put_space();
    text_format_lat_long(s16(x), s16(y));
}

/** Within a week of sailing the keeper names a port, farther away only the part of the world. */
const NEAR = 7 * CELLS_A_DAY;

/**
 * Option `job_goods_hint`, after the keeper's greeting: if the hero has agreed to buy goods for the head trader or for his ruler, and hasn't got all of them on board, where they are sold. He only hears
 * of ports in which he has been: so it's what he could have written down, and nothing that he has to find out himself. Nothing if no port sells them now.
 */
export function says_where_job_goods_are(): void {
    const { chapter } = job, goods = u8(job.subject);
    if ((chapter !== Job.buy_goods && chapter !== Job.royal_trade) || g.snr_shared.subsection < agreed_part(chapter) || goods_on_board(goods) >= job.amount) {
        return;
    }
    const ways = ways_to_ports(), seller = nearest_seller(goods, ways), goods_name = g.goods_names(goods);
    if (!seller) {
        return;
    }
    const visited = nearest_seller(goods, ways, has_been_in);
    if (seller.port === g.cur_port) {
        dialog_vendor_adds_ours("hint_here", goods_name);
    } else if (visited && visited.way <= NEAR) {
        dialog_vendor_adds_ours("hint_port", goods_name, port_ptr(visited.port).name);
    } else {
        with_region_of(seller.port, (region) => dialog_vendor_adds_ours("hint_region", goods_name, region));
    }
}
