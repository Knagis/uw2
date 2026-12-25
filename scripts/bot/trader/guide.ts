// What a player of a guide knows: which goods each Market sells from which Economy on, the base prices, where ships are built and mates wait. All of it is the game's own tables, read once at the
// start of a run; what changes in a game (price levels, Economy, who owns a port) the trader remembers by himself, see memory.ts.
import { g } from "../../../src/game/gen/globals.ts";
import type { GoodsId, MarketRegionId, PersonId, PortId, ShipTypeId } from "../../../src/game/gen/ids.ts";
import { GOODS_COUNT, ID_NONE, MARKET_PLACES, SHIP_TEMPLATE_FIRST } from "../../../src/game/gen/limits.ts";
import { ds } from "../../../src/game/machine/mem.ts";
import { nation_ptr, person_ptr, port_economy_ptr, port_ptr, region_prices_ptr, ship_ptr, ship_type_ptr } from "../../../src/game/main_exe/core/tables.ts";
import { CONTROLLER } from "../../../src/game/main_exe/port/controller.ts";
import { market_goods_category } from "../../../src/game/main_exe/port/market_prices.ts";

/** The ports with a Market; the other ones have only a Harbor. */
export const MARKETS = 100;
const TYPES = 25, SHIPYARD_MODELS = 8, SHARED_MODELS = 18, PEOPLE = 128, NATIONS = 6;

/** Goods that a Market sells. */
export interface Ware {
    readonly goods: GoodsId;
    readonly category: number;
    /** The price at a level of 100 %, before tax and haggling. */
    readonly base: number;
    /** From this Economy on it's for sale. */
    readonly need: number;
    readonly is_specialty: boolean;
}

export interface PortFacts {
    readonly id: PortId;
    readonly name: string;
    readonly x: number;
    readonly y: number;
    readonly wares: readonly Ware[];
    /** What the Market pays at a level of 100 %, for all goods. */
    readonly pays: readonly number[];
    /** Economy, Industry and owner when a game begins. */
    readonly economy: number;
    readonly industry: number;
    readonly nation: number;
    /** How many percent of the port support each nation then. */
    readonly support: readonly number[];
    /** No investments here. */
    readonly is_capital: boolean;
    /** What the Shipyard builds, in its order. */
    readonly models: readonly ShipTypeId[];
}

export interface ShipFacts {
    readonly type: ShipTypeId;
    readonly name: string;
    /** Industry from which on it's built. */
    readonly industry: number;
    readonly turn: number;
    readonly power: number;
    readonly durability: number;
    readonly sail_kind: number;
    /** It sails also without wind, as if there were some. */
    readonly has_oars: boolean;
    readonly min_sailors: number;
    /** The most bunks. */
    readonly bunks: number;
    readonly capacity: number;
    readonly price: number;
}

/** Somebody who looks for work when a game begins. */
export interface Mate {
    readonly person: PersonId;
    readonly port: PortId;
    /** (levels) x (the best ability): nobody follows a hero who has less in the same ability. */
    readonly worth: number;
    /** Which ability that is, as person_t has them in a row. */
    readonly best: number;
}

export interface Guide {
    readonly ports: readonly PortFacts[];
    readonly ships: readonly ShipFacts[];
    readonly goods: readonly string[];
    readonly categories: readonly number[];
    /** Used ships that any port can have, poor ones the first of them only. */
    readonly shared_models: readonly ShipTypeId[];
    readonly mates: readonly Mate[];
}

/** ship_t.flags; a ship without them is rowed. */
const HAS_SAILS = 0x10;
const text_at = (at: number): string => {
    let text = "";
    for (let code = ds.rd8(at); code !== 0; code = ds.rd8(++at)) {
        text += String.fromCharCode(code);
    }
    return text;
};

const ABILITIES = 0x14, HIRE_ABILITIES = 7;
/** person_t: the first of the abilities that are asked for when somebody is hired. */
export const ability = (person: PersonId, n: number): number => ds.rd8(person_ptr(person).p + ABILITIES + n);

function facts_of(id: PortId): PortFacts {
    const port = port_ptr(id), economy = port_economy_ptr(id), region = region_prices_ptr(economy.price_zone as MarketRegionId);
    const wares: Ware[] = [];
    for (let place = 0; place < MARKET_PLACES && region.goods(place) !== ID_NONE; place++) {
        const goods = region.goods(place);
        wares.push({ goods, category: market_goods_category(goods), base: region.buy_base(place), need: region.commerce_need(place) * 10, is_specialty: false });
    }
    const { specialty } = economy;
    if (specialty !== ID_NONE) {
        wares.push({ goods: specialty, category: market_goods_category(specialty), base: economy.specialty_price, need: economy.specialty_need * 10, is_specialty: true });
    }
    const rows = g.shipyard_model_rows(economy.shipyard_level);
    return {
        id, name: text_at(port.name), x: port.x, y: port.y, wares,
        pays: Array.from({ length: GOODS_COUNT }, (_, goods) => (goods === specialty ? economy.specialty_price / 2 : region.sell_base(goods))),
        economy: economy.commerce, industry: economy.industry, nation: port.flags & CONTROLLER,
        support: Array.from({ length: NATIONS }, (_, nation) => economy.support(nation)),
        is_capital: Array.from({ length: NATIONS }, (_, nation) => nation_ptr(nation).capital_port).includes(id),
        models: Array.from({ length: SHIPYARD_MODELS }, (_, i) => rows.type(i)).filter((type) => type < TYPES),
    };
}

/** Reads the guide from the tables of the game that has just been loaded: the start of a run. */
export function read_guide(): Guide {
    return {
        ports: Array.from({ length: MARKETS }, (_, id) => facts_of(id as PortId)),
        ships: Array.from({ length: TYPES }, (_, type) => {
            const { industry_div10, turn, power, durability, sail_kind, min_sailors, crew_div10, capacity, price } = ship_type_ptr(type as ShipTypeId);
            return {
                type: type as ShipTypeId, name: text_at(ship_ptr(SHIP_TEMPLATE_FIRST + type).name), industry: industry_div10 * 10, turn, power, durability, sail_kind, has_oars: (ship_ptr(SHIP_TEMPLATE_FIRST + type).flags & HAS_SAILS) === 0, min_sailors,
                bunks: crew_div10 * 10, capacity, price: price * 10,
            };
        }),
        goods: Array.from({ length: GOODS_COUNT }, (_, goods) => text_at(g.goods_names(goods))),
        categories: Array.from({ length: GOODS_COUNT }, (_, goods) => market_goods_category(goods as GoodsId)),
        shared_models: Array.from({ length: SHARED_MODELS }, (_, i) => g.used_ship_shared_models(i)),
        mates: Array.from({ length: PEOPLE }, (_, person) => person as PersonId).filter((person) => {
            const { port, fleet, post, nation_flags } = person_ptr(person);
            return port < MARKETS && fleet === ID_NONE && post === 0 && (nation_flags & 0x20) !== 0;
        }).map((person) => {
            const abilities = Array.from({ length: HIRE_ABILITIES }, (_, n) => ability(person, n)), best = abilities.indexOf(Math.max(...abilities));
            const { port, sea_level, battle_level } = person_ptr(person);
            return { person, port, worth: (sea_level + battle_level) * abilities[best]!, best };
        }),
    };
}
