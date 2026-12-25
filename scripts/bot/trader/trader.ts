// The trader: a script (game.ts) that plays the game as somebody who only wants to earn money by trading, with a guide beside him. In each port: sells, looks after ships and crew, thinks where to go next
// (plan.ts), buys for it, and sails there.
import { g } from "../../../src/game/gen/globals.ts";
import type { GoodsId, PersonId, PortId, ShipSlotId, ShipTypeId } from "../../../src/game/gen/ids.ts";
import { CARGO_PLACES, GOODS_COUNT, NATION_NONE, PORT_SUPPLY_FIRST } from "../../../src/game/gen/limits.ts";
import type { GameEvent } from "../../../src/game/machine/game_events.ts";
import { fame_ptr, person_ptr, port_ptr, supply_ptr } from "../../../src/game/main_exe/core/tables.ts";
import { opt } from "../../../src/game/main_exe/options.ts";
import { own_steps } from "../../../src/game/main_exe/port/ship_steps.ts";
import { SHIPS } from "../../../src/game/shared/rules.ts";
import type { u16 } from "../../../src/game/x86/int.ts";
import { Ending } from "../../../src/game/main_exe/core/ending.ts";
import { own_nation } from "../../../src/game/main_exe/port/controller.ts";
import { Job } from "../../../src/game/main_exe/port/job.ts";
import { Building } from "../../../src/game/main_exe/port/town.ts";
import { balance, borrow } from "../bank.ts";
import { assign, hire_mate, holder_of, Post, recruit, sleep, treat } from "../crew.ts";
import { active_ships, ship_in } from "../fleet.ts";
import type { Script } from "../game.ts";
import { type Hands, MenuOf } from "../hands.ts";
import { barrels, sailors_in_fleet, set_sail, supply } from "../harbor.ts";
import { buy, invest, look, room_on, sell } from "../market.ts";
import { capital, is_wanted, meet_ruler, mission, tax_free_permit } from "../palace.ts";
import { sail_to } from "../sea.ts";
import { buy_used, collect, damage, invest_in_yard, new_models, order, remodel, repair, sell_ship, used_ships, value_of } from "../shipyard.ts";
import { has_door } from "../street.ts";
import { visit, wait_for_guards } from "../visits.ts";
import { ability, type Guide, MARKETS, type PortFacts, type ShipFacts } from "./guide.ts";
import { leg, type Legs, legs_for, unpleasant_days, with_experience } from "./legs.ts";
import { Memory, month_now, type Seen } from "./memory.ts";
import { AHEAD, barrels_for, type Errand, type Fleet, type Lot, type Plan, Planner, type Situation } from "./plan.ts";
import { has_left, is_limited, purse_of, ROW, Row, rules_now } from "./prices.ts";
import { date_now, day_now, type Diary } from "./result.ts";
import type { Settings } from "./settings.ts";
import { earned_until, EVERYWHERE, type FameOffer, is_open, missing_fame, patron_gold, type Supply, type Way, ways_to, with_ships } from "./steps.ts";
import {
    best_purchase, BIGGER, bunks_for, cost_of, cost_of_new, days_to_build, fleet_of, free_mates, HELM, LOOKOUT, MOST_SHIPS, MOST_SPENT, type Offer, type Purchase, room_of, ship_level, types_offered, type Vessel,
    vessels_now, worth_a_look,
} from "./ships.ts";
import {
    accepts, errands_for, fame_for, fame_of_port, FOR_KING, gold_to_win_port, greatest_fame, has_permit, is_done, permit_months, permit_price, stake_for, title_now, worth_a_month,
} from "./titles.ts";
import { waters_at, way_between } from "./ways.ts";

const TAX_FREE_PERMIT = 35, INVENTORY = 20;
/** Steps of the day: the Market closes at 20:00, and a visit takes up to 4. */
const CLOSES = 60, VISIT = 3;
const DAY = 72;
/** A nation that likes the hero less than this seizes him at the doors of its ports now and then. */
const FRIENDLY = 75;
/** Nights in the Lodge after a defeat, at most. */
const MOST_NIGHTS = 5;
/** More battles in the same waters don't make them worse: enemies come and go. A storm stays where it is, so a ship lost there counts like several battles, each time. */
const MOST_BATTLES = 4, WRECK = 3;
/** g.weather: there is a storm. */
const STORM = 1;
/** The game hides these from some heroes; far away in any case. */
const HIDDEN = 0x20;
/** So long he looks for sailors, in days. */
const MOST_DAYS = 25;
/** Points of damage on a ship with which he goes to the Shipyard. */
const DAMAGED = 6;
/** So many days count when he asks himself what he buys and earns in a month. */
const LATELY = 60;
/** With so much gold he thinks of a title, if it's worth so much. */
const RICH = 100_000, WORTH_A_TITLE = 50_000;
/** The first three titles are for easy missions. */
const HIGHEST_WANTED = 3;
/** What a title costs a fleet without guns that flees from everybody who hunts it: so much of all that it would earn. Measured, see trade_bot.md. */
const HUNTED = 0.65;
/** Enough gold for some food; the bank lends it to a hero without a title. */
const A_LITTLE = 1000;
/** The game keeps the used ships of the last three ports. */
const OFFERS_KEPT = 3;
/** So many ships he has built at the same time. */
const MOST_ORDERED = 2;

/** Ali's debts in Istanbul: so many, each for so much gold and trade fame. */
const DEBTS = 4, A_DEBT = 10_000, FAME_OF_DEBT = 500, MOST_FAME = 50_000;
/** He thinks about ships that are closed to him every so many days: those of the next two steps, the biggest few of each, beside the biggest few that are open. */
const THINKS_AGAIN = 15, OF_EACH = 2;
/** Ports that he would win for fame aren't farther away than so many days, and he has so many of them in mind. */
const NEAR_ENOUGH = 15, PORTS_IN_MIND = 4;

/** To judge what a bigger purse or stock would bring he looks back at so many months. At once he invests at most this part of his gold for it. */
const MONTHS_BACK = 3, FOR_GROWTH = 0.3;
/** A purse with less than this part left is empty to him. */
const NEARLY_EMPTY = 0.1;
/** An investment of so much makes the Economy one point higher at the month's end; no Market takes more in a month. */
const GOLD_A_POINT = 300, MOST_IN_A_MONTH = 50_000, MOST_ECONOMY = 1000;
/** person_t.traits: looks for work in the Pub, not in the Lodge. */
const IN_THE_PUB = 0x10;
/** person_t.skills: with it a first mate finds the way (Auto Sail). */
const CELESTIAL_NAVIGATION = 0x10;
const is_in_pub = (person: PersonId): boolean => (person_ptr(person).traits & IN_THE_PUB) !== 0;

/** How much of these goods a ship carries. */
function amount_on(slot: ShipSlotId, goods: GoodsId): number {
    const hold = supply_ptr(slot);
    return Array.from({ length: CARGO_PLACES }, (_, i) => (hold.cargo_goods(i) === goods ? hold.cargo_qty(i) : 0)).reduce((sum, amount) => sum + amount, 0);
}

/** UW2_SHOW_THOUGHTS=1: why he does what he does. */
const SHOW_THOUGHTS = process.env.UW2_SHOW_THOUGHTS !== undefined;
const think = (thought: () => string): void => {
    if (SHOW_THOUGHTS) {
        console.log(`${date_now()} ${String(Math.floor(g.time_tick / 3)).padStart(2, "0")}:${g.time_tick % 3}0 ${thought()}`);
    }
};

const note_month = <K>(months: Map<K, number[]>, key: K): void => {
    const known = months.get(key) ?? [];
    if (known.at(-1) !== month_now()) {
        months.set(key, [...known.slice(-MONTHS_BACK), month_now()]);
    }
};

/** Option `earned_ships`: a ship that is closed to him, and the way that he takes to it. */
interface Wish {
    readonly ship: ShipFacts;
    readonly way: Way;
    /** What such ships would earn beyond those that he can have now. */
    readonly worth: number;
}

/** What he has learned on the way; goes back with a saved game. */
interface Known {
    memory: Map<PortId, Seen>;
    /** How much longer than reckoned the legs take that he has sailed, see with_experience. */
    legs: Map<number, number>;
    /** How long a stop takes, in steps of 20 minutes. */
    stop: number;
    trail: PortId[];
    /** Where he sailed to last time, from each port. */
    usual: Map<PortId, PortId>;
    /** Battles met and ships lost in storms, by waters; they fade. */
    dangers: Map<number, number>;
    dangers_month: number;
    /** Where the goods on board were bought, and for how much each: by ship and goods. */
    origins: Map<string, { readonly port: PortId; readonly cost: number }>;
    /** When he looked at the ships of a port last: how many stops he had made, how much money and how many ships he had. */
    looked: Map<PortId, { readonly stops: number; readonly money: number; readonly ships: number; readonly mates: number; readonly open: number }>;
    /** Ships that are being built for him: when they are ready, and how much they carry. */
    ordered: Map<PortId, { readonly ready: number; readonly room: number; readonly worth: number }>;
    /** What another captain would be worth, and when he thought about it. */
    captain_worth: number;
    captain_day: number;
    /** Option `earned_ships`: what he is after, when he thought about it and on which step he was then; what the next title would be worth for the ships that it opens; the month in which he paid into a Shipyard. */
    wish: Wish | undefined;
    wish_day: number;
    wish_step: number;
    title_ships: number;
    yards: Map<PortId, number>;
    debts_paid: number;
    invested: Map<string, number>;
    /** What he has bought in the last 60 days, and what he has earned until each day. */
    spent: { readonly port: PortId; readonly day: number; readonly gold: number }[];
    earned: { readonly day: number; readonly in_all: number; readonly sold: number }[];
    /** With option `market_purse`: in which months he has emptied the purse of a port. With `market_stock`: when he has bought up some goods there, by port and goods. */
    emptied: Map<PortId, number[]>;
    bought_up: Map<string, number[]>;
}

/** He has nothing left to go on with: no gold for food, no goods, no second ship, no bank. */
export class Broke extends Error {}

export class Trader {
    #h: Hands;
    readonly #guide: Guide;
    readonly #settings: Settings;
    readonly #diary: Diary;
    readonly #memory: Memory;
    #known: Omit<Known, "memory">;
    /** So many nights he lets pass before he tries again: who has beaten him may be gone then. */
    #nights_to_wait = 0;
    #bound_for: PortId = 0;
    /** How often he has got where he wanted. */
    public voyages = 0;
    /** The game was over on the way there: he doesn't try it again for a while. */
    readonly #deadly = new Set<PortId>();
    /** Called in the harbor before he sails: the game is saved, and what he knows. */
    readonly #before_sailing: (trader: Trader) => Script;
    readonly #is_over: () => boolean;

    public constructor(h: Hands, guide: Guide, settings: Settings, diary: Diary, before_sailing: (trader: Trader) => Script, is_over: () => boolean) {
        this.#h = h;
        this.#guide = guide;
        this.#settings = settings;
        this.#diary = diary;
        this.#memory = new Memory(guide);
        this.#before_sailing = before_sailing;
        this.#is_over = is_over;
        this.#known = {
            legs: new Map(), stop: 10, trail: [], usual: new Map(), dangers: new Map(), dangers_month: month_now(), origins: new Map(), looked: new Map(), ordered: new Map(), captain_worth: 0, captain_day: -Infinity,
            wish: undefined, wish_day: -Infinity, wish_step: 0, title_ships: 0, yards: new Map(), debts_paid: 0, invested: new Map(),
            spent: [], earned: [], emptied: new Map(), bought_up: new Map(),
        };
    }

    public save(): Known {
        return structuredClone({ ...this.#known, memory: this.#memory.save() });
    }
    /** Goes on from there after the game was over, in a new game with new hands. */
    public continue_with(h: Hands, { memory, ...known }: Known): void {
        this.#h = h;
        this.#nights_to_wait = Math.min(this.#nights_to_wait + 1, MOST_NIGHTS);
        this.#deadly.add(this.#bound_for);
        this.#memory.restore(memory);
        // what he met on the way he doesn't forget
        this.#known = { ...structuredClone(known), dangers: this.#known.dangers };
    }
    public get hands(): Hands {
        return this.#h;
    }

    /** From a port on, in the street or in a building, until the run is over. */
    public *play(): Script {
        for (;;) {
            yield* this.#stop();
            if (this.#is_over()) {
                return;
            }
        }
    }

    /** Something has happened at sea or in port. */
    public hear(event: GameEvent): void {
        if (event.kind === "goodsSold") {
            this.#memory.has_sold(event.port, event.goods, event.amount * event.price);
        } else if (event.kind === "goodsBought") {
            this.#memory.has_bought(event.port, event.goods, event.amount);
        }
        const is_battle = event.kind === "battleBegan" && (event.attacker === g.hero_id || event.defender === g.hero_id);
        const is_wreck = (event.kind === "gameOver" && event.reason === Ending.storm) || (event.kind === "shipLost" && (g.weather & STORM) !== 0);
        if (is_battle || is_wreck) { // the waters where the fleet is now are dangerous
            const { x, y } = g.hero_fleet, waters = waters_at(x, y), before = this.#known.dangers.get(waters) ?? 0;
            this.#known.dangers.set(waters, is_wreck ? before + WRECK : Math.max(before, Math.min(MOST_BATTLES, before + 1)));
        }
    }

    // ------------------------------------------------------------ a stop
    get #here(): PortId {
        return g.cur_port as PortId;
    }
    get #facts(): PortFacts {
        return this.#guide.ports[this.#here]!;
    }

    *#stop(): Script {
        const h = this.#h, arrived = day_now();
        let nights = 0;
        const enter = function* (building: number): Script<boolean> {
            const { day } = g.date;
            const inside = yield* visit(h, building);
            nights += g.date.day === day ? 0 : 1;
            return inside;
        };
        const waited = has_door(Building.lodge) ? yield* this.#wait_for_guards() : 0;
        for (let night = 0; night < this.#nights_to_wait && (yield* h.enter(Building.lodge)); night++) {
            yield* sleep(h);
        }
        yield* this.#look_after_crew(enter);
        let plan: Plan | undefined;
        if (yield* enter(Building.market)) {
            const before = this.#memory.economy(this.#here), { economy } = this.#memory.look(day_now(), waited);
            for (const { goods, need } of this.#facts.wares) { // his investments show
                if (need > before && need <= economy && this.#diary.investments.some(({ port }) => port === this.#facts.name)) {
                    this.#diary.revealed.push({ date: date_now(), port: this.#facts.name, goods: this.#guide.goods[goods]! });
                }
            }
            this.#look_back();
            if (this.#is_over()) {
                return;
            }
            this.#think_of_closed_ships();
            plan = this.#plan();
            if (this.#wants_ships() || this.#wants_mates() || this.#gold_for_yard() > 0) {
                if (is_limited(rules_now())) {
                    yield* this.#trade({ ...plan, trades: plan.trades.filter(({ kind }) => kind === "sell") }); // what he would sell anyway; the rest is worth more elsewhere
                } else {
                    yield* this.#sell_all(); // a ship that he gives away takes along what is on it
                }
                this.#memory.look(day_now());
                yield* this.#become_patron(enter);
                yield* this.#grow(enter);
                yield* enter(Building.market);
                this.#memory.look(day_now());
                plan = this.#plan();
            }
            const has_won = yield* this.#win_port(enter), has_invested = yield* this.#invest();
            if (has_won || has_invested) {
                this.#memory.look(day_now());
                plan = this.#plan();
            }
            const { trades, way, per_day } = plan;
            think(() => `${this.#facts.name}, ${g.gold} gold, levels ${this.#memory.of(this.#here)!.levels.join(" ")}, ${Math.round(per_day)} a day: ${way.slice(0, 6).map((port) => this.#guide.ports[port]!.name).join(" - ")}; `
                + trades.map(({ kind, ship, goods, amount }) => `${kind} ${amount} ${this.#guide.goods[goods]} (${ship})`).join(", "));
            this.#diary.add("unsold", plan.unsold);
            yield* this.#trade(plan);
            this.#note_purse();
            const { levels } = this.#memory.look(day_now());
            const expected = plan.row.slice(0, levels.length);
            if (levels.join(" ") !== expected.join(" ")) {
                think(() => `levels ${levels.join(" ")}, not ${expected.join(" ")}`);
            }
            yield* this.#buy_for_king();
            yield* this.#see_king();
            yield* this.#look_up_lenders(enter);
        } else { // it's closed for a while, or he isn't welcome
            this.#memory.look(day_now(), waited, false);
            plan = this.#plan();
        }
        if (!plan) {
            throw new Error(`nowhere to go from ${this.#facts.name}`);
        }
        this.#diary.add("nights", nights);
        yield* this.#sail(plan, arrived, nights);
    }

    *#wait_for_guards(): Script<number> {
        const began = day_now();
        yield* wait_for_guards(this.#h);
        return Math.min(1, day_now() - began);
    }

    /** What has become of the money. */
    #look_back(): void {
        const vessels = this.#vessels(), goods = this.#hold(vessels).reduce((sum, { goods: kind, amount }) => sum + this.#facts.pays[kind]! * amount, 0);
        const from_jobs = this.#settings.jobs * (month_now() - this.#known.dangers_month), fame = fame_ptr(g.hero_id);
        if (from_jobs > 0) {
            fame.trade = Math.min(MOST_FAME, fame.trade + from_jobs) as u16;
            this.#diary.fame_from.jobs += from_jobs;
        }
        this.#diary.look(Math.round(goods), vessels.reduce((sum, { room }) => sum + room, 0), fame_ptr(g.hero_id).title);
        if (this.#known.dangers_month !== month_now()) {
            this.#known.dangers_month = month_now();
            for (const [waters, n] of this.#known.dangers) {
                this.#known.dangers.set(waters, n * 0.9);
            }
        }
        this.#known.spent = this.#known.spent.filter(({ day }) => day_now() - day <= LATELY);
        this.#known.earned = [...this.#known.earned.filter(({ day }) => day_now() - day <= LATELY), { day: day_now(), in_all: this.#diary.profit, sold: this.#diary.sold }];
    }

    // ------------------------------------------------------------ thinking
    #vessels(): Vessel[] {
        return vessels_now(this.#guide);
    }
    #fleet(vessels: readonly Vessel[]): Fleet {
        return fleet_of(vessels);
    }

    #legs(fleet: Fleet): Legs {
        return with_experience(legs_for(fleet.speeds, g.date.month >= 3 && g.date.month < 9), this.#known.legs);
    }

    /** The goods on board, as the planner wants them. */
    #hold(vessels: readonly Vessel[]): Lot[] {
        return vessels.flatMap(({ slot }, ship) => {
            const hold = supply_ptr(slot!);
            return Array.from({ length: CARGO_PLACES }, (_, i) => ({ goods: hold.cargo_goods(i) as GoodsId, amount: hold.cargo_qty(i) })).filter(({ goods, amount }) => goods < GOODS_COUNT && amount > 0)
                .map(({ goods, amount }) => {
                    const origin = this.#known.origins.get(`${slot} ${goods}`);
                    return { ship, goods, amount, from: origin?.port ?? this.#here, cost: origin?.cost ?? 0 };
                });
        });
    }

    /** All that he knows now. */
    #situation(vessels: readonly Vessel[]): Situation {
        const guide = this.#guide, memory = this.#memory, fleet = this.#fleet(vessels), { title } = fame_ptr(g.hero_id), fame = fame_ptr(g.hero_id), own = own_nation();
        const ports = guide.ports.map(({ id }) => id);
        const permits = Array.from({ length: INVENTORY }, (_, i) => g.inventory(i) - TAX_FREE_PERMIT);
        const legs = this.#legs(fleet);
        return {
            guide, here: this.#here, legs, day: g.date.day, tick: g.time_tick, gold: g.gold, hold: this.#hold(vessels),
            food: vessels.reduce((sum, { slot }) => sum + (slot === undefined ? 0 : barrels(slot).food), 0), fleet, markets: memory.markets(), rules: rules_now(),
            month_days: new Date(Date.UTC(1501 + g.date.year, g.date.month + 1, 0)).getUTCDate(),
            economies: ports.map((port) => memory.economy(port)), titles: ports.map((port) => (memory.nation(port) === own ? title : 0)),
            permits: ports.map((port) => (permits.includes(memory.nation(port)) ? 1 : 0)),
            delays: ports.map((port) => {
                const nation = memory.nation(port);
                return this.#is_hidden(port) || this.#deadly.has(port) || (nation !== NATION_NONE && fame.nation_fame(nation) < FRIENDLY) ? Infinity : (memory.of(port)?.held_up ?? 0) * DAY / 2;
            }),
            errands: this.#errands(), unpleasant: unpleasant_days(legs, this.#known.dangers, this.#settings.simplicity, is_limited(rules_now())), simplicity: this.#settings.simplicity, forbidden: this.#settings.forbidden,
            trail: this.#known.trail, usual: this.#known.usual.get(this.#here), stop: this.#known.stop,
        };
    }
    #is_hidden(port: PortId): boolean {
        return (port_ptr(port).flags & HIDDEN) !== 0;
    }

    #plan(vessels: readonly Vessel[] = this.#vessels()): Plan {
        const began = performance.now();
        let plan = new Planner(this.#situation(vessels)).best();
        if (!plan && this.#deadly.size > 0) {
            this.#deadly.clear();
            plan = new Planner(this.#situation(vessels)).best();
        }
        this.#diary.add_thought("plans");
        this.#diary.thinking += (performance.now() - began) / 1000;
        if (!plan) {
            throw new Error(`nowhere to go from ${this.#facts.name}`);
        }
        return plan;
    }

    /**
     * What he'd have some weeks from now with these ships and this gold, all goods sold here now: as it is, and with other ships, other gold or other changes. If something limits the Markets, much is
     * chance in what he finds. So he tries each of the two also with the way that he has found for the other one.
     */
    #compare(vessels: readonly Vessel[], gold: number): (vessels: readonly Vessel[], gold: number, changes?: Partial<Situation>) => readonly [number, number] {
        const think_through = (ships: readonly Vessel[], left: number, changes: Partial<Situation>): { readonly planner: Planner; worth: number; readonly way: readonly PortId[] } => {
            const began = performance.now(), planner = new Planner({ ...this.#situation(ships), hold: [], errands: [], gold: left, ...changes }, true), plan = planner.best();
            this.#diary.add_thought("comparisons");
            this.#diary.thinking += (performance.now() - began) / 1000;
            return { planner, worth: plan?.worth ?? left, way: plan?.way ?? [] };
        };
        let now: ReturnType<typeof think_through> | undefined;
        return (ships, left, changes = {}) => {
            now ??= think_through(vessels, gold, {});
            const then = think_through(ships, left, changes);
            if (is_limited(rules_now())) {
                now.worth = Math.max(now.worth, now.planner.along(then.way));
                then.worth = Math.max(then.worth, then.planner.along(now.way));
            }
            return [now.worth, then.worth];
        };
    }

    /** What else than trade it's worth to go somewhere for. */
    #errands(): Errand[] {
        const errands: Errand[] = [];
        if (this.#known.captain_worth > 0 && this.#needs_captain()) {
            const ports = this.#mates_wanted().map((mate) => mate.port).filter((port) => port !== this.#here && day_now() - (this.#memory.of(port)?.asked ?? -Infinity) > 60);
            errands.push({ ports, worth: this.#known.captain_worth / 2, days: this.#settings.payback * 30 }); // perhaps he isn't there any more
        }
        if (this.#wants_title()) {
            errands.push(...errands_for(this.#guide, this.#memory, { home: capital() as PortId, worth: this.#title_worth(), days: this.#settings.payback * 30 }));
        }
        errands.push(...this.#errands_for_ships());
        return errands.map((errand) => ({ ...errand, ports: errand.ports.filter((port) => port !== this.#here) }));
    }

    // ------------------------------------------------------------ the king
    /** What he spends in a port in a month. */
    #spends(port: PortId): number {
        return this.#known.spent.reduce((sum, one) => (one.port === port ? sum + one.gold : sum), 0) / this.#months_known();
    }
    /** How long he has been writing that down. */
    #months_known(): number {
        return Math.max(1, (day_now() - (this.#known.earned[0]?.day ?? day_now())) / 30);
    }
    /** What the next title would save until it has to have paid for itself. */
    #title_worth(): number {
        const { titles, payback } = this.#settings, { earned } = this.#known, a_month_earned = (this.#diary.profit - (earned[0]?.in_all ?? 0)) / this.#months_known();
        if (titles !== "always" && this.#months_known() < 1.8) {
            return 0; // he is new to it, or was away
        }
        const a_month = worth_a_month(this.#guide, this.#memory, (port) => this.#spends(port), a_month_earned, titles === "always" ? 0 : HUNTED);
        return Math.max(titles === "always" ? WORTH_A_TITLE : 0, a_month * payback + this.#known.title_ships);
    }
    #wants_title(): boolean {
        return this.#settings.titles !== "never" && title_now() < HIGHEST_WANTED && (mission() !== undefined || (g.gold > RICH && this.#title_worth() >= WORTH_A_TITLE));
    }
    /** Someone in Istanbul wants his money back: that's fame, and he has enough. */
    public pays_debts(): boolean {
        if (this.#here !== capital() || !this.#settings.debts) {
            return false;
        }
        return (g.gold > RICH && this.#wants_title() && greatest_fame() < fame_for(title_now() + 2)) || (g.gold > 2 * A_DEBT && this.#gain_of_debts(1) > A_DEBT);
    }
    public has_paid_debt(): void {
        this.#known.debts_paid++;
        this.#diary.fame_from.debts += FAME_OF_DEBT;
    }
    /** What it brings to pay so many debts, or all, for bigger ships, less the gold. */
    #gain_of_debts(most = DEBTS): number {
        const { a_point, points } = this.#fame_wanted(), n = this.#settings.debts ? Math.min(most, DEBTS - this.#known.debts_paid, Math.ceil(points / FAME_OF_DEBT)) : 0;
        return Math.min(points, n * FAME_OF_DEBT) * a_point - n * A_DEBT;
    }
    /** For the fame he goes to those who want their money back; the Harbor is on his way anyway. */
    *#look_up_lenders(enter: (building: number) => Script<boolean>): Script {
        for (const building of [Building.pub, Building.shipyard, Building.bank]) {
            if (this.#gain_of_debts(1) > A_DEBT && this.pays_debts()) {
                yield* enter(building);
            }
        }
    }

    /** At home, when he has loaded: the king, for a title; and the Tax Free Permit. */
    *#see_king(): Script {
        const h = this.#h;
        if (this.#here !== capital() || !has_door(Building.palace) || g.time_tick > CLOSES - VISIT) {
            return;
        }
        const wants_title = this.#wants_title();
        if (wants_title && is_wanted().waits && !is_wanted().known && !mission()) {
            yield* visit(h, Building.harbor); // there he hears of it
        }
        const wants_audience = wants_title && (mission() ? is_done(this.#guide) : is_wanted().known);
        const at_home = this.#guide.ports.filter(({ id }) => this.#memory.nation(id) === own_nation()).reduce((sum, { id }) => sum + this.#spends(id), 0);
        const wants_permit = (): boolean => title_now() > 0 && !has_permit(own_nation()) && g.gold > 2 * permit_price() && at_home / 6 * permit_months() > permit_price();
        if (!(wants_audience || wants_permit()) || !(yield* visit(h, Building.palace))) {
            return;
        }
        const has = (goods: GoodsId): number => active_ships().reduce((sum, slot) => sum + amount_on(slot, goods), 0);
        for (let audience = 0; wants_audience && audience < 2; audience++) { // what he has with him he can hand over at once
            const { title: got, mission: next } = yield* meet_ruler(h, (offer) => accepts(offer, has));
            think(() => `the king: ${got === undefined ? "no title" : `title ${got}`}${next ? `, mission ${next.kind}, ${next.subject}, ${next.amount}` : ""}, fame ${greatest_fame()}`);
            if (got !== undefined) {
                this.#diary.titles.push({ date: date_now(), title: got });
            }
            if (next?.kind !== Job.royal_trade) {
                break;
            }
        }
        if (h.sees_menu(MenuOf.palace) && wants_permit()) {
            const got = yield* tax_free_permit(h);
            think(() => `Tax Free Permit: ${got}, ${g.gold} gold left`);
        }
    }

    /** In the Market at home, before he sees the king: some goods that he may ask for. */
    *#buy_for_king(): Script {
        if (this.#here !== capital() || !this.#wants_title() || !is_wanted().waits || mission() || !this.#is_in_market()) {
            return;
        }
        for (const { goods, amount } of FOR_KING) {
            const slot = active_ships().find((one) => room_on(one) >= amount);
            if (slot !== undefined && active_ships().every((one) => amount_on(one, goods) < amount) && look().offers.some((offer) => offer.goods === goods)) {
                yield* buy(this.#h, goods, slot, amount);
            }
        }
    }

    /** In the Market: invests so much that the port comes to his nation, if that's worth it for a title or for bigger ships. True: he has. */
    *#win_port(enter: (building: number) => Script<boolean>): Script<boolean> {
        const { titles, invests, payback } = this.#settings, for_title = titles !== "never" && (this.#wants_title() || title_now() > 0), { a_point, points } = this.#fame_wanted();
        if (!invests || this.#facts.is_capital || !(for_title || a_point > 0) || !this.#is_in_market()) {
            return false;
        }
        const yard = (opt.earned_ships || opt.dearer_ports) && has_door(Building.shipyard) && g.time_tick <= CLOSES - VISIT;
        const stake = gold_to_win_port(this.#spends(this.#here), { title: for_title ? this.#title_worth() : 0, a_point, points, months: payback }, yard), gold = stake ? stake.market + stake.yard : 0;
        if (!stake || gold === 0 || gold > g.gold / 2) {
            return false;
        }
        const why = a_point > 0 ? "fame" : "the port", { name: port } = this.#facts;
        think(() => `wins ${port} for ${stake.market} in the Market and ${stake.yard} in the Shipyard, ${why}`);
        if (stake.market > 0) {
            this.#diary.investments.push({ date: date_now(), port, gold: yield* invest(this.#h, stake.market), why });
        }
        if (stake.yard > 0 && (yield* enter(Building.shipyard))) {
            this.#diary.investments.push({ date: date_now(), port, gold: yield* invest_in_yard(this.#h, stake.yard), why });
            yield* enter(Building.market);
        }
        return true;
    }

    // ------------------------------------------------------------ the Market
    *#sell_all(): Script {
        for (const { slot } of this.#vessels()) {
            for (const { goods, amount } of this.#hold(this.#vessels()).filter(({ ship }) => this.#vessels()[ship]!.slot === slot)) {
                yield* this.#sell(goods, slot!, amount);
            }
        }
    }
    *#sell(goods: GoodsId, slot: ShipSlotId, amount: number): Script {
        yield* sell(this.#h, goods, slot, amount);
        if (amount_on(slot, goods) === 0) {
            this.#known.origins.delete(`${slot} ${goods}`);
        }
    }
    /** Has he just bought the last of these goods? */
    #note_sold_out(goods: GoodsId): void {
        const { wares, id } = this.#facts, n = wares.findIndex((ware) => ware.goods === goods), row = this.#memory.markets().subarray(id * ROW, (id + 1) * ROW);
        if (has_left(rules_now(), row, n, wares[n]!.base, this.#memory.economy(id)) < 1) {
            this.#diary.add("sold_out", 1);
            note_month(this.#known.bought_up, `${id} ${goods}`);
        }
    }
    /** Is the Market's purse empty now? */
    #note_purse(): void {
        const { id } = this.#facts, rules = rules_now(), purse = purse_of(rules, this.#memory.economy(id));
        if (rules.purse !== Infinity && purse - this.#memory.markets()[id * ROW + Row.paid_in_all]! < purse * NEARLY_EMPTY) {
            note_month(this.#known.emptied, id);
        }
    }
    /** What a point more of Economy here would bring him each month, if he goes on as in the last months: a bigger purse where he empties it, a bigger stock of the goods that he buys up. */
    #worth_of_point(): number {
        const { id, wares } = this.#facts, rules = rules_now(), { earned, emptied, bought_up } = this.#known, month = month_now(), first = earned[0];
        const often = (months: readonly number[] = []): number => months.filter((one) => month - one < MONTHS_BACK).length / Math.min(MONTHS_BACK, this.#diary.months + 1);
        const profit = this.#diary.profit - (first?.in_all ?? 0), sold = this.#diary.sold - (first?.sold ?? 0);
        const by_purse = rules.purse === Infinity || sold <= 0 ? 0 : often(emptied.get(id)) * rules.purse * Math.max(0, profit) / sold;
        const by_stock = rules.stock === Infinity ? 0 : wares.reduce((sum, { goods, base }) =>
            sum + often(bought_up.get(`${id} ${goods}`)) * (rules.stock_in_gold > 0 ? rules.stock_in_gold / base : rules.stock) * this.#diary.profit_each(goods), 0);
        return Math.max(by_purse, by_stock); // where both are used up, more of one alone is no help
    }
    /** False: he has left it for the Shipyard, say, and wasn't let in again, e.g. because a palace guard looks for him. */
    #is_in_market(): boolean {
        return this.#h.sees_menu(MenuOf.market);
    }
    /** Does what is planned here. */
    *#trade(plan: Plan): Script {
        const vessels = this.#vessels();
        for (const { kind, ship, goods, amount } of this.#is_in_market() ? plan.trades : []) {
            const slot = vessels[ship]!.slot!;
            if (kind === "sell") {
                yield* this.#sell(goods, slot, amount);
            } else if (look().offers.some((offer) => offer.goods === goods)) { // the specialty can be sold out before he thought
                const had = amount_on(slot, goods), before = this.#known.origins.get(`${slot} ${goods}`)?.cost ?? 0, bought = yield* buy(this.#h, goods, slot, amount);
                this.#known.spent.push({ port: this.#here, day: day_now(), gold: bought.amount * bought.price });
                this.#known.origins.set(`${slot} ${goods}`, { port: this.#here, cost: (had * before + bought.amount * bought.price) / Math.max(1, had + bought.amount) });
                this.#note_sold_out(goods);
            }
        }
    }

    /** Invests here if goods that appear then pay it back, or a bigger purse and stock. The hero is in the Market. True: he has. */
    *#invest(): Script<boolean> {
        const { wares, is_capital, id, name } = this.#facts, economy = this.#memory.economy(id), key = `${id} ${month_now()}`;
        const missing = wares.filter(({ need }) => need > economy).sort((a, b) => a.need - b.need);
        const for_growth = this.#worth_of_point() * this.#settings.payback > GOLD_A_POINT;
        if (!this.#settings.invests || is_capital || (missing.length === 0 && !for_growth) || this.#known.invested.has(key)) {
            return false;
        }
        this.#known.invested.set(key, 0);
        const pay = function* (this: Trader, gold: number, why: string): Script<boolean> {
            if (!this.#is_in_market()) {
                return false;
            }
            const paid = yield* invest(this.#h, gold);
            this.#diary.investments.push({ date: date_now(), port: name, gold: paid, why });
            return true;
        }.bind(this);
        const vessels = this.#vessels(), compare = this.#compare(vessels, g.gold);
        const days = this.#settings.payback * 30;
        for (const ware of missing.slice(0, 2)) {
            const cost = (ware.need - economy) * GOLD_A_POINT;
            if (cost > g.gold * 0.8) {
                break;
            }
            const economies = this.#guide.ports.map(({ id: port }) => (port === id ? ware.need : this.#memory.economy(port)));
            const [now, then] = compare(vessels, g.gold, { economies }), gain = (then - now) * days / AHEAD - cost;
            if (gain > cost) { // what he reckons isn't so exact
                return yield* pay(Math.min(cost, MOST_IN_A_MONTH), this.#guide.goods[ware.goods]!);
            }
        }
        const growth = Math.min(MOST_IN_A_MONTH, (MOST_ECONOMY - economy) * GOLD_A_POINT, Math.floor(g.gold * FOR_GROWTH / GOLD_A_POINT) * GOLD_A_POINT);
        return for_growth && growth > 0 && (yield* pay(growth, "a bigger Market"));
    }

    // ------------------------------------------------------------ ships and people
    /** Is it worth to go to the Shipyard for ships? */
    #wants_ships(): boolean {
        const { id, models } = this.#facts;
        if (models.length === 0 || !has_door(Building.shipyard) || g.time_tick > CLOSES - VISIT) {
            return false;
        }
        if (this.#is_ship_ready()) {
            return true;
        }
        const vessels = this.#vessels(), smallest = vessels.at(-1)!, may_add = this.#may_add(), money = this.#money(), before = this.#known.looked.get(id);
        if (before) { // the used ships stay the same until he has been in three other ports
            const since = new Set(this.#known.trail.slice(0, this.#diary.stops - before.stops).filter((port) => port !== id));
            if (since.size < OFFERS_KEPT && money < before.money * 1.4 && vessels.length === before.ships && free_mates().length <= before.mates && this.#open_here() <= before.open) {
                return false;
            }
        }
        return this.#types_here().some((type) => {
            const ship = this.#guide.ships[type]!;
            return cost_of(ship) < money * MOST_SPENT && room_of(ship) > smallest.room * (may_add ? 0.9 : BIGGER);
        });
    }
    /** What the Shipyard here may have and sells to him; `all`: also what it wouldn't sell to him. */
    #types_here(all = false): ShipTypeId[] {
        const facts = opt.earned_ships ? { ...this.#facts, industry: this.#memory.industry(this.#here) } : this.#facts;
        return types_offered(this.#guide, facts, this.#memory.economy(this.#here)).filter((type) => all || is_open(type));
    }
    /** Option `earned_ships`: how many of them are open to him now. */
    #open_here(): number {
        return opt.earned_ships ? this.#types_here().length : 0;
    }
    /** The ship that he has ordered here is ready, and he has a captain for it or a smaller one to sell. */
    #is_ship_ready(): boolean {
        const order_here = this.#known.ordered.get(this.#here);
        return order_here !== undefined && day_now() >= order_here.ready && (this.#may_add() || this.#vessels().at(-1)!.room * BIGGER < order_here.room);
    }
    #may_add(): boolean {
        return free_mates().length > 0 && active_ships().length < MOST_SHIPS;
    }
    /** Gold, and the goods on board at ordinary prices here. */
    #money(): number {
        return g.gold + this.#hold(this.#vessels()).reduce((sum, { goods, amount }) => sum + this.#facts.pays[goods]! * amount, 0);
    }

    /** People who look for work, by the guide, and would follow him. */
    #mates_wanted(): { readonly person: PersonId; readonly port: PortId }[] {
        const { sea_level, battle_level } = g.hero, { title } = fame_ptr(g.hero_id);
        return this.#guide.mates.filter(({ person, worth, best }) => {
            const own = (sea_level + battle_level) * ability(g.hero_id, best);
            return person_ptr(person).post === 0 && worth + 20 <= own + Math.floor(own * title / 10);
        });
    }
    /** He has nobody for the next ship, besides the ones for those that he has ordered. */
    #needs_captain(): boolean {
        return free_mates().length <= this.#known.ordered.size && active_ships().length + free_mates().length < MOST_SHIPS;
    }
    #wants_mates(): boolean {
        const { captain_day } = this.#known, day = day_now(), vessels = this.#vessels();
        if (!this.#needs_captain()) {
            return false;
        }
        if (day - captain_day > 10) { // what would another ship bring?
            this.#known.captain_day = day;
            const money = this.#money(), smallest = vessels.at(-1)!;
            const offers = this.#types_here().map((type) => this.#guide.ships[type]!).filter((ship) => room_of(ship) >= smallest.room * 0.9)
                .map((ship) => ({ ship, cost: cost_of(ship) }));
            const biggest = worth_a_look(offers, money * MOST_SPENT).slice(0, opt.earned_ships ? OF_EACH : 1); // of the small ones the biggest can be the slowest, too
            const best = biggest.length > 0 ? this.#best_purchase(biggest, vessels, money, true) : undefined;
            this.#known.captain_worth = best?.gain ?? 0;
            think(() => `another captain with a ${(best ?? biggest[0])?.ship.name} would earn ${Math.round(this.#known.captain_worth)}; perhaps in ${this.#mates_wanted().map(({ port }) => this.#guide.ports[port]!.name).join(", ")}`);
        }
        return this.#known.captain_worth > 0 && this.#mates_wanted().some(({ port }) => port === this.#here) && day - (this.#memory.of(this.#here)?.asked ?? -Infinity) > 5;
    }

    #best_purchase(offers: readonly Offer[], vessels: readonly Vessel[], gold: number, may_add: boolean): Purchase | undefined {
        const compare = this.#compare(vessels, gold), days = this.#settings.payback * 30;
        if (!is_limited(rules_now())) {
            return best_purchase(offers, vessels, gold, may_add, compare, { ahead: AHEAD, days });
        }
        const on_board = (slot: ShipSlotId): number => this.#hold(vessels).reduce((sum, { ship, amount, cost = 0 }) => (vessels[ship]!.slot === slot ? sum + amount * cost : sum), 0);
        return best_purchase(offers, vessels, gold, may_add, compare, { ahead: AHEAD, days, on_board, must_gain: 1 });
    }

    /** Hires a captain and buys ships, as far as it's worth it. What is on board and can be sold is sold. */
    *#grow(enter: (building: number) => Script<boolean>): Script {
        const h = this.#h;
        if (this.#wants_mates()) {
            const here = this.#mates_wanted().filter(({ port }) => port === this.#here).map(({ person }) => person);
            for (const building of [Building.lodge, Building.pub]) {
                if (this.#needs_captain() && here.some((person) => is_in_pub(person) === (building === Building.pub)) && (yield* h.enter(building))) {
                    yield* hire_mate(h, (person) => here.includes(person), true);
                }
            }
            this.#memory.look(day_now()).asked = day_now();
        }
        for (let bought = 0; bought < 3 && this.#wants_ships(); bought++) {
            if (!(yield* enter(Building.shipyard))) {
                return;
            }
            if (!(yield* this.#buy_ship())) {
                this.#known.looked.set(this.#here, { stops: this.#diary.stops, money: this.#money(), ships: active_ships().length, mates: free_mates().length, open: this.#open_here() });
                return;
            }
            this.#known.captain_day = -Infinity;
            yield* this.#look_after_crew(enter);
        }
    }

    /** In the Shipyard: takes the ship that he has ordered, buys a used one or orders one, whichever pays best. True: he has another ship now. */
    *#buy_ship(): Script<boolean> {
        const h = this.#h, here = this.#here, { industry, name: port } = this.#facts, gold = g.gold, level = ship_level(), vessels = this.#vessels(), smallest = vessels.at(-1)!;
        const bought = (slot: ShipSlotId | undefined, ship: string): slot is ShipSlotId => {
            if (slot !== undefined) {
                this.#diary.purchases.push({ date: date_now(), ship, price: gold - g.gold, port });
            }
            return slot !== undefined;
        };
        if (this.#is_ship_ready()) {
            // never in exchange for another one: the original then sells whatever has moved into its place (option trade_in_delivery)
            if (!this.#may_add()) {
                yield* this.#sell_ship(smallest.slot!, vessels[0]!.slot!);
            }
            this.#known.ordered.delete(here);
            const slot = yield* collect(h);
            think(() => `takes the ship that he has ordered: ${slot}`);
            if (slot !== undefined) {
                return true;
            }
        }
        const used = used_ships().filter(({ type }) => is_open(type)).map(({ type }) => this.#guide.ships[type]!).map((ship) => ({ ship, cost: cost_of(ship, level) }));
        // only where he comes again and again, or where he is a patron: there he comes back for it
        const is_patron = this.#known.yards.has(here), comes_again = is_patron || this.#known.trail.filter((port_before) => port_before === here).length >= 2;
        const can_order = !this.#known.ordered.has(here) && this.#known.ordered.size < MOST_ORDERED && comes_again;
        const built = can_order ? (yield* new_models(h)).filter(({ type }) => is_open(type)).map(({ type }) => this.#guide.ships[type]!).map((ship) => ({ ship, cost: cost_of_new(ship, level), days: days_to_build(ship, industry) })) : [];
        const purchase = this.#best_purchase(worth_a_look([...used, ...built], gold * MOST_SPENT), vessels, gold, this.#may_add());
        think(() => `used: ${used.map(({ ship }) => ship.name).join(", ")}; new: ${built.map(({ ship }) => ship.name).join(", ")}: ${purchase
            ? `${purchase.days === undefined ? "buys" : "orders"} ${purchase.ship.name}${purchase.instead_of === undefined ? "" : ` for ship ${purchase.instead_of}`}, ${Math.round(purchase.cost)}, gain ${Math.round(purchase.gain)}`
            : "nothing"}`);
        if (!purchase) {
            return false;
        }
        const { ship, instead_of, days } = purchase, name = `${ship.name.slice(0, 6)}${this.#diary.purchases.length % 100}`;
        if (days !== undefined) {
            const ready = yield* order(h, { type: ship.type, name, hull: 0, bunks: bunks_for(ship), guns: 0 });
            if (ready !== undefined) {
                this.#known.ordered.set(here, { ready: Math.ceil(day_now()) + ready, room: room_of(ship), worth: is_patron ? purchase.gain + purchase.cost : 0 });
                bought(0, `${ship.name} (new)`);
            }
            return false;
        }
        const trades_in = instead_of !== undefined && free_mates().length === 0;
        const slot = yield* buy_used(h, ship.type, { name, ...(instead_of !== undefined && { instead_of }) });
        if (!bought(slot, ship.name)) {
            return false;
        }
        if (instead_of !== undefined && !trades_in && instead_of !== slot) {
            yield* this.#sell_ship(instead_of, slot);
        }
        for (const one of active_ships()) {
            yield* this.#fit_out(one);
        }
        return true;
    }

    /** Sells a ship; if it's the hero's own he goes to the other one. */
    #sell_ship(slot: ShipSlotId, other: ShipSlotId): Script<number> {
        return sell_ship(this.#h, slot, supply_ptr(slot).captain === g.hero_id ? other : undefined);
    }

    /** Only the bunks that are needed, no guns: the rest is room for goods. The hero is in the Shipyard. */
    *#fit_out(slot: ShipSlotId): Script {
        const { ship } = ship_in(slot), facts = this.#guide.ships[ship.type]!, bunks = bunks_for(facts);
        if (ship.max_sailors + ship.max_guns > bunks + 3 && ship_in(slot).place.sailors <= bunks && g.gold > facts.price / 10 + 500) {
            yield* remodel(this.#h, slot, bunks, 0);
        }
    }

    /** Sailors, repairs, who does what on board. */
    *#look_after_crew(enter: (building: number) => Script<boolean>): Script {
        const h = this.#h;
        const manning = this.#vessels().map(({ slot, crew }) => ({ slot: slot!, sailors: crew }));
        const missing = (): number => manning.reduce((sum, { slot, sailors }) => sum + Math.max(0, sailors - ship_in(slot).place.sailors), 0);
        const is_enough = (): boolean => manning.every(({ slot, sailors }) => ship_in(slot).place.sailors >= sailors - 1);
        /** Hardly anybody on one of the ships: after a battle or without food. In a poor port it takes weeks to find so many, but without them he gets nowhere. */
        const is_helpless = (): boolean => manning.some(({ slot, sailors }) => ship_in(slot).place.sailors < sailors / 2);
        for (let tries = 0; tries < (is_helpless() ? MOST_DAYS : 4) && !is_enough(); tries++) {
            if (!(yield* enter(Building.pub))) {
                break;
            }
            if (missing() > g.pub_enthusiasm * Math.min(1, this.#memory.economy(this.#here) / 500)) {
                yield* treat(h);
            }
            yield* recruit(h, manning);
            if (is_enough()) {
                break;
            }
            yield* h.leave(); // tomorrow some more
            if (yield* h.enter(Building.lodge)) {
                yield* sleep(h);
            }
        }
        yield* h.leave();
        yield* assign(h, this.#vessels().map(({ slot }) => ({ slot: slot!, helm: HELM, lookout: LOOKOUT })));
        if (active_ships().some((slot) => damage(slot) >= DAMAGED) && (yield* enter(Building.shipyard))) {
            yield* repair(h);
        }
    }

    /** There is no gold for food: sells everything here, also a ship, and borrows what the bank lends to anybody. */
    *#scrape_together(): Script {
        think(() => `no gold for food: ${g.gold}`);
        if (yield* visit(this.#h, Building.market)) {
            yield* this.#sell_all();
        }
        const vessels = this.#vessels();
        if (g.gold < A_LITTLE && vessels.length > 1 && has_door(Building.shipyard) && (yield* visit(this.#h, Building.shipyard))) {
            yield* this.#sell_ship(vessels.at(-1)!.slot!, vessels[0]!.slot!);
        }
        if (g.gold < A_LITTLE && balance() <= 0 && has_door(Building.bank) && (yield* visit(this.#h, Building.bank))) {
            yield* borrow(this.#h, A_LITTLE);
        }
    }

    // ------------------------------------------------------------ option `earned_ships`: ships that are closed to him
    /**
     * Now and then, where there is a Shipyard: would he rather have a ship that is closed to him, and is it worth the way to it? Reckoned like his other investments: what the ships earn within `payback`,
     * and it has to bring twice its price.
     */
    #think_of_closed_ships(): void {
        const known = this.#known, own = own_steps().trade;
        if (!opt.earned_ships || this.#facts.models.length === 0 || (day_now() - known.wish_day < THINKS_AGAIN && own === known.wish_step)) {
            return;
        }
        known.wish_day = day_now();
        known.wish_step = own;
        known.wish = undefined;
        known.title_ships = 0;
        const { models, name: port, is_capital } = this.#facts, here = this.#here, industry = this.#memory.industry(here), level = ship_level(), money = this.#money(), vessels = this.#vessels();
        const offers = this.#types_here(true).map((type) => this.#guide.ships[type]!).map((ship): Offer => ({ ship, cost: models.includes(ship.type) && ship.industry <= industry ? cost_of_new(ship, level) : cost_of(ship, level) }));
        const compare = this.#compare(vessels, money), days = this.#settings.payback * 30;
        /** What so many of these ships would earn, less what they cost, if he has paid `price` for the way to them and gets the first one `after` so many days. */
        const gain_with = (wanted: number, { ship, cost }: Offer, { most, every }: Supply, after: number, price: number): number => {
            const { fleet, n, sold } = with_ships(vessels, ship, Math.min(wanted, most, Math.floor(Math.max(0, money - price) * MOST_SPENT / cost)), free_mates().length);
            if (n < wanted && n < 2) {
                return 0; // that's what he has tried before, or nothing
            }
            const paid = n * cost - sold.reduce((sum, slot) => sum + value_of(slot), 0), [now, then] = compare(fleet, money - price - paid);
            return earned_until(days, (then + price + paid - now) / AHEAD, n, after, every) - paid;
        };
        const gain_of = (offer: Offer, supply: Supply, after = 0, price = 0): number => {
            const with_one = gain_with(1, offer, supply, after, price);
            return with_one > 0 ? Math.max(with_one, gain_with(supply.most, offer, supply, after, price)) : 0;
        };
        const best_of = (some: readonly Offer[]): { readonly offer: Offer; readonly gain: number }[] => worth_a_look(some, money * MOST_SPENT).slice(0, OF_EACH)
            .map((offer) => ({ offer, gain: gain_of(offer, EVERYWHERE) })).toSorted((a, b) => b.gain - a.gain);
        const [best_open] = best_of(offers.filter(({ ship }) => is_open(ship.type))), open_gain = Math.max(0, best_open?.gain ?? 0), closed = offers.filter(({ ship }) => !is_open(ship.type));
        const better = [own + 1, own + 2].flatMap((step) => best_of(closed.filter(({ ship }) => SHIPS[ship.type]!.trade === step))).filter(({ gain }) => gain > open_gain).toSorted((a, b) => b.gain - a.gain);
        const fame = this.#fame_offers();
        // the Shipyard here, and those that have some of his gold already
        const yards = [...new Set([...(is_capital || g.time_tick > CLOSES - VISIT ? [] : [here]), ...known.yards.keys()])];
        const builds = (yard: PortId, ship: ShipFacts): boolean => this.#guide.ports[yard]!.models.includes(ship.type) && ship.industry <= this.#memory.industry(yard);
        let most = 0;
        for (const { offer, gain } of better) {
            if (SHIPS[offer.ship.type]!.title === title_now() + 1) {
                known.title_ships = Math.max(known.title_ships, gain - open_gain);
            }
            for (const way of ways_to(offer.ship.type, yards.filter((yard) => builds(yard, offer.ship)), fame).filter((one) => gain - open_gain > 2 * one.gold)) {
                const to_build = way.patron === undefined ? undefined : days_to_build(offer.ship, this.#memory.industry(way.patron)); // there he gets one after the other
                const worth = gain_of(offer, { ...EVERYWHERE, every: to_build ?? EVERYWHERE.every }, way.days + (to_build ?? 0), way.gold) - open_gain;
                if (worth - 2 * way.gold > most) {
                    most = worth - 2 * way.gold;
                    known.wish = { ship: offer.ship, way, worth };
                }
            }
        }
        const { wish } = known, [first] = better;
        if (first) {
            const way = wish === undefined ? "none" : `${wish.way.patron === undefined ? "fame" : "patron"}${wish.ship === first.offer.ship ? "" : ` for ${wish.ship.name}`}`;
            this.#diary.wanted.push({ date: date_now(), port, ship: first.offer.ship.name, gain: Math.round(first.gain), open_gain: Math.round(open_gain), way });
            think(() => `would like ${better.map(({ offer: { ship }, gain }) => `${ship.name} (${Math.round(gain)})`).join(", ")}; can have ${best_open?.offer.ship.name} (${Math.round(open_gain)}); ${
                wish ? `for ${wish.ship.name}: ${JSON.stringify(wish.way)}, worth ${Math.round(wish.worth)}` : "no way pays"}; fame ${fame_ptr(g.hero_id).trade}, level ${g.hero.sea_level}`);
        }
    }

    /** What each point of trade fame is worth to him now, for the ship that he is after, and how many he needs. */
    #fame_wanted(): { readonly a_point: number; readonly points: number } {
        const { wish } = this.#known, points = wish && wish.way.fame > 0 ? missing_fame(SHIPS[wish.ship.type]!.trade! - (wish.way.patron === undefined ? 0 : 1)) : 0;
        return points > 0 ? { a_point: Math.max(0, wish!.worth - wish!.way.for_yard) / wish!.way.fame, points } : { a_point: 0, points: 0 };
    }
    /** Where he could get trade fame: ports that aren't too far away and that he can win in one visit, and debts. */
    #fame_offers(): FameOffer[] {
        const memory = this.#memory, own = own_nation(), money = this.#money(), legs = this.#legs(this.#fleet(this.#vessels()));
        const ports = this.#guide.ports.filter(({ id, is_capital }) => !is_capital && memory.nation(id) !== own && !this.#is_hidden(id) && !this.#deadly.has(id) && (id === this.#here || legs.days[leg(this.#here, id)]! < NEAR_ENOUGH))
            .map(({ id, models }): FameOffer => {
                const economy = memory.economy(id), industry = memory.industry(id), left = MOST_IN_A_MONTH;
                const stake = stake_for(memory.support(id), { level: economy, left }, models.length > 0 ? { level: industry, left } : undefined);
                return { port: id, fame: fame_of_port(id, economy, industry), gold: stake ? stake.market + stake.yard : Infinity };
            }).filter(({ fame, gold }) => fame > 0 && gold <= money / 2);
        const debts = this.#settings.debts ? Array.from({ length: DEBTS - this.#known.debts_paid }, (): FameOffer => ({ port: undefined, fame: FAME_OF_DEBT, gold: A_DEBT })) : [];
        return [...ports, ...debts];
    }

    /** So much he puts into the Shipyard here to be its patron: as much as it takes this month, if he has twice that. */
    #gold_for_yard(): number {
        const { wish } = this.#known;
        if (wish?.way.patron !== this.#here || !has_door(Building.shipyard) || g.time_tick > CLOSES - VISIT) {
            return 0;
        }
        const gold = Math.min(patron_gold(wish.ship.type, this.#here) ?? 0, MOST_IN_A_MONTH - g.cur_port_economy.industry_invest);
        return gold <= this.#money() / 2 ? gold : 0;
    }
    *#become_patron(enter: (building: number) => Script<boolean>): Script {
        const gold = this.#gold_for_yard(), { wish } = this.#known;
        if (gold === 0 || !wish || !(yield* enter(Building.shipyard))) {
            return;
        }
        const paid = yield* invest_in_yard(this.#h, gold), left = patron_gold(wish.ship.type, this.#here) ?? 0;
        this.#known.yards.set(this.#here, month_now());
        this.#diary.investments.push({ date: date_now(), port: this.#facts.name, gold: paid, why: "patron" });
        think(() => `puts ${paid} into the Shipyard for ${wish.ship.name}; ${left} are missing`);
        if (left === 0) {
            this.#diary.has_step(own_steps().trade + 1, "patron", this.#here);
        }
    }

    /** Ships that are ready where he is a patron; and for the one that he is after: ports that he can win, Istanbul for its debts, the Shipyard that gets the rest of the gold. */
    #errands_for_ships(): Errand[] {
        const { wish, yards, ordered } = this.#known, { a_point, points } = this.#fame_wanted(), days = this.#settings.payback * 30;
        const errands: Errand[] = [...ordered].filter(([, { ready, worth }]) => worth > 0 && day_now() >= ready).map(([port, { worth }]) => ({ ports: [port], worth, days }));
        if (!wish) {
            return errands;
        }
        if (a_point > 0) {
            const legs = this.#legs(this.#fleet(this.#vessels()));
            errands.push(...this.#fame_offers().flatMap(({ port, fame, gold }) => {
                const worth = Math.min(points, fame) * a_point - gold;
                return port !== undefined && worth > gold ? [{ ports: [port], worth, days }] : [];
            }).toSorted((a, b) => b.worth * (days - legs.days[leg(this.#here, b.ports[0]!)]!) - a.worth * (days - legs.days[leg(this.#here, a.ports[0]!)]!)).slice(0, PORTS_IN_MIND));
            const debts = this.#gain_of_debts();
            if (debts > A_DEBT) {
                errands.push({ ports: [capital() as PortId], worth: debts, days });
            }
        }
        const { patron } = wish.way;
        if (patron !== undefined && points === 0 && yards.get(patron) !== month_now()) {
            errands.push({ ports: [patron], worth: Math.max(0, wish.worth - (patron_gold(wish.ship.type, patron) ?? 0)), days });
        }
        return errands;
    }

    // ------------------------------------------------------------ at sea
    /** To the Harbor, supplies, and off to the next Market, perhaps over ports on the way. */
    *#sail(plan: Plan, arrived: number, nights: number): Script {
        const h = this.#h, from = this.#here;
        this.#bound_for = plan.to;
        this.#diary.leaves();
        yield* h.leave();
        yield* this.#before_sailing(this);
        let is_poor = false;
        for (;;) {
            const vessels = this.#vessels(), legs = this.#legs(this.#fleet(vessels)), next = legs.first[leg(this.#here, plan.to)]! as PortId, days = legs.days[leg(this.#here, next)]!;
            if (!(yield* h.enter(Building.harbor))) {
                throw new Error("no way into the Harbor");
            }
            yield* supply(h, vessels.map(({ slot, crew }) => {
                const { ship } = ship_in(slot!), hold = supply_ptr(slot!);
                const goods = Array.from({ length: CARGO_PLACES }, (_, i) => (hold.cargo_goods(i) < GOODS_COUNT ? hold.cargo_qty(i) : 0)).reduce((sum, n) => sum + n, 0);
                const each = Math.min(barrels_for(crew, days), Math.floor((ship.max_cargo - goods) / 2));
                return { slot: slot!, water: each, food: each, lumber: 0 };
            }));
            if (this.#here === from) {
                const took = (day_now() - arrived - nights / 2) * DAY;
                this.#known.stop = Math.max(5, Math.min(30, this.#known.stop * 0.8 + took * 0.2));
            }
            if (!(yield* set_sail(h))) {
                if (is_poor || this.#here >= PORT_SUPPLY_FIRST) {
                    throw new Broke(`can't sail from ${this.#here}: ${sailors_in_fleet()} sailors, ${g.gold} gold`);
                }
                is_poor = true;
                yield* this.#scrape_together();
                continue;
            }
            const left = day_now(), sailed_from = this.#here;
            const mate = holder_of(Post.first_mate), can_auto = mate !== undefined && (person_ptr(mate).skills & CELESTIAL_NAVIGATION) !== 0;
            yield* sail_to(h, next, { by_hand: !can_auto });
            const took = day_now() - left;
            this.#diary.add("days_at_sea", took);
            const way = leg(sailed_from, next), factor = this.#known.legs.get(way) ?? 1;
            think(() => `${took.toFixed(1)} days, not ${days.toFixed(1)}; by the guide ${(days / factor).toFixed(2)}`);
            this.#known.legs.set(way, Math.max(0.4, Math.min(3, factor * (took / days) ** (this.#known.legs.has(way) ? 0.3 : 0.6))));
            if (this.#here < PORT_SUPPLY_FIRST) {
                break;
            }
        }
        this.#deadly.clear();
        this.#nights_to_wait = 0;
        this.voyages++;
        this.#known.usual.set(from, this.#here);
        this.#known.trail.unshift(from);
        this.#known.trail.length = Math.min(this.#known.trail.length, 8);
        this.#diary.arrived(this.#here, way_between(from, this.#here)!.steps);
    }
}
