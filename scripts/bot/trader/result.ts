// What a run is measured by: everything that happened, by month and in all. It listens to the game's own events, so nothing is counted twice or forgotten.
import { g } from "../../../src/game/gen/globals.ts";
import type { GoodsId, PersonId, PortId } from "../../../src/game/gen/ids.ts";
import type { GameEvent } from "../../../src/game/machine/game_events.ts";
import { fame_ptr } from "../../../src/game/main_exe/core/tables.ts";
import { own_steps } from "../../../src/game/main_exe/port/ship_steps.ts";
import { STEPS } from "../../../src/game/shared/rules.ts";
import { balance } from "../bank.ts";
import { active_ships } from "../fleet.ts";
import { value_of } from "../shipyard.ts";
import type { Guide } from "./guide.ts";
import type { Settings } from "./settings.ts";

export interface Trade {
    goods: string;
    bought: number;
    spent: number;
    sold: number;
    earned: number;
    /** What the goods that were sold had cost. */
    cost: number;
}
export interface Leg {
    from: string;
    to: string;
    times: number;
    /** Steps by sea, and days that it took in all. */
    steps: number;
    days: number;
    /** What was earned with goods at its end, less what they had cost. */
    profit: number;
}
/** What happened in a time. */
export interface Tally {
    stops: number;
    days_at_sea: number;
    /** Nights in the Lodge because a building was closed. */
    nights: number;
    bought: number;
    sold: number;
    /** Of what was sold, less what it had cost. */
    profit: number;
    invested: number;
    ships: number;
    battles: number;
    escaped: number;
    game_overs: number;
    /** Days that were lost because he went on from a save. */
    days_lost: number;
    ships_lost: number;
    sailors_lost: number;
    /** What he would have sold as well if the Market had still had gold for it, at its price; goods that he couldn't sell in two ports count twice. */
    unsold: number;
    /** How often he bought the last of some goods that a Market had for the month. */
    sold_out: number;
}
const nothing = (): Tally => ({
    stops: 0, days_at_sea: 0, nights: 0, bought: 0, sold: 0, profit: 0, invested: 0, ships: 0, battles: 0, escaped: 0, game_overs: 0, days_lost: 0, ships_lost: 0, sailors_lost: 0, unsold: 0, sold_out: 0,
});

export interface Month extends Tally {
    /** The month that has ended, e.g. "1522/06". */
    readonly name: string;
    /** On him, in the bank, what his goods would bring where he is, and what a Shipyard would give for his ships: at the first stop of the next month. */
    readonly gold: number;
    readonly bank: number;
    readonly goods: number;
    readonly ship_value: number;
    readonly fleet: number;
    readonly room: number;
    readonly title: number;
    /** Trade fame. Trade itself brings none: ports that come to his nation by his investments do, and jobs. */
    readonly fame: number;
    /** His own step on the trade track of option `earned_ships`, and his Navigation Level. */
    readonly step: number;
    readonly level: number;
}

/** When he had a step of option `earned_ships` for the first time, in months: by trade fame, by his Navigation Level, or as the patron of a Shipyard, only there. */
export interface StepReached {
    readonly step: number;
    readonly by: "fame" | "level" | "patron";
    readonly after: number;
    readonly port?: string;
}

export interface Result {
    readonly settings: Settings;
    readonly luck: number;
    readonly months: readonly Month[];
    readonly total: Tally;
    readonly goods: readonly Trade[];
    readonly legs: readonly Leg[];
    /** How often he went round between the same two, three ... ports, e.g. "Athens - Istanbul". */
    readonly loops: readonly { readonly ports: string; readonly times: number }[];
    readonly purchases: readonly { readonly date: string; readonly ship: string; readonly price: number; readonly port: string }[];
    readonly investments: readonly { readonly date: string; readonly port: string; readonly gold: number; readonly why: string }[];
    /** Goods that appeared where he had invested. */
    readonly revealed: readonly { readonly date: string; readonly port: string; readonly goods: string }[];
    readonly ports_won: readonly { readonly date: string; readonly port: string }[];
    readonly titles: readonly { readonly date: string; readonly title: number }[];
    readonly steps: readonly StepReached[];
    /** Option `earned_ships`: when he would rather have had a ship that was closed to him, and had the gold for it. `way`: what he does about it. */
    readonly wanted: readonly { readonly date: string; readonly port: string; readonly ship: string; readonly gain: number; readonly open_gain: number; readonly way: string }[];
    /** Trade fame from what isn't a port: the debts that he has paid, and Settings.jobs. */
    readonly fame_from: { readonly debts: number; readonly jobs: number };
    /** Any other events, and how often. */
    readonly events: Readonly<Record<string, number>>;
    /** How many kinds of goods made 90 % of the income, and the part of the first. */
    readonly diversity: { readonly kinds: number; readonly first: number };
    /** He had nothing left to go on with, so the run ended before its time. */
    readonly is_broke: boolean;
    /** When he had so much for the first time, with the goods on board and what is in the bank, in months from the start on. */
    readonly reached: readonly { readonly gold: number; readonly after: number }[];
    /** When he had the goal, in months. */
    readonly goal_after: number | undefined;
    readonly date: string;
    readonly gold: number;
    readonly seconds: number;
    /** Real time for his thinking, in seconds. */
    readonly thinking: number;
}

export const date_now = (): string => `${1501 + g.date.year}/${String(g.date.month + 1).padStart(2, "0")}/${String(g.date.day + 1).padStart(2, "0")}`;
const DAYS = 86_400_000;
/** Days since a fixed one, with the part of the day. */
export const day_now = (): number => Date.UTC(1501 + g.date.year, g.date.month, g.date.day + 1) / DAYS + g.time_tick / 72;

const QUIET: ReadonlySet<string> = new Set(["buildingEntered", "goodsBought", "goodsSold", "portLeft", "portEntered", "gameSaved", "dutyAssigned", "captainChanged", "titleMenu", "gameLoaded"]);
const LONGEST_LOOP = 5;
const DAYS_IN_A_MONTH = 30.4;
/** For Result.reached. The last one is 200 ingots. */
export const MILESTONES = [10_000, 100_000, 500_000, 2_000_000] as const;

/** Keeps the record of a run. */
export class Diary {
    readonly #guide: Guide;
    readonly #settings: Settings;
    readonly #months: Month[] = [];
    readonly #total = nothing();
    #month = nothing();
    readonly #goods = new Map<GoodsId, Trade>();
    readonly #legs = new Map<string, Leg>();
    readonly #loops = new Map<string, number>();
    readonly #events = new Map<string, number>();
    readonly #ports: PortId[] = [];
    readonly #average = new Map<string, number>(); // what the goods on each ship have cost
    #left: { readonly port: PortId; readonly day: number } | undefined;
    #profit = 0;
    #name = "";
    readonly #began = day_now();
    readonly #reached: { gold: number; after: number }[] = [];
    public readonly purchases: { date: string; ship: string; price: number; port: string }[] = [];
    public readonly investments: { date: string; port: string; gold: number; why: string }[] = [];
    public readonly revealed: { date: string; port: string; goods: string }[] = [];
    public readonly ports_won: { date: string; port: string }[] = [];
    public readonly titles: { date: string; title: number }[] = [];
    readonly #steps: StepReached[] = [];
    public readonly wanted: { date: string; port: string; ship: string; gain: number; open_gain: number; way: string }[] = [];
    public readonly fame_from = { debts: 0, jobs: 0 };
    public thinking = 0;
    public luck = 0;

    public constructor(guide: Guide, settings: Settings) {
        this.#guide = guide;
        this.#settings = settings;
        this.#name = this.#month_name();
    }

    #month_name(): string {
        return date_now().slice(0, 7);
    }
    #name_of(port: PortId): string {
        return this.#guide.ports[port]?.name ?? `supply port ${port}`;
    }
    public add(what: keyof Tally, n: number): void {
        this.#month[what] += n;
        this.#total[what] += n;
    }
    /** He has thought about something. */
    public add_thought(kind: string): void {
        this.#events.set(kind, (this.#events.get(kind) ?? 0) + 1);
    }
    public get stops(): number {
        return this.#total.stops;
    }
    /** What trade has brought until now, less what the goods had cost. */
    public get profit(): number {
        return this.#total.profit;
    }
    /** What was sold until now, in gold. */
    public get sold(): number {
        return this.#total.sold;
    }
    /** What one of these goods has brought on average. */
    public profit_each(goods: GoodsId): number {
        const { earned = 0, cost = 0, sold = 0 } = this.#goods.get(goods) ?? {};
        return sold > 0 ? Math.max(0, earned - cost) / sold : 0;
    }
    public get months(): number {
        return this.#months.length;
    }

    /** The game says what happens. `hero`: who he is. */
    public hear(event: GameEvent, hero: PersonId): void {
        if (!QUIET.has(event.kind)) {
            this.#events.set(event.kind, (this.#events.get(event.kind) ?? 0) + 1);
        }
        switch (event.kind) {
            case "goodsBought": case "goodsSold":
                this.#trade(event);
                break;
            case "gameOver":
                this.add_thought(`gameOver ${event.reason}`);
                break;
            case "invested":
                this.add("invested", event.gold);
                break;
            case "shipBought":
                this.add("ships", 1);
                break;
            case "shipLost":
                this.add("ships_lost", 1);
                break;
            case "sailorsLost":
                this.add("sailors_lost", 1);
                break;
            case "portChangedHands":
                if (event.to === (g.hero.nation_flags & 0xF)) {
                    this.ports_won.push({ date: date_now(), port: this.#name_of(event.port) });
                }
                break;
            case "battleBegan":
                if (event.attacker === hero || event.defender === hero) {
                    this.add("battles", 1);
                }
                break;
        }
    }

    #trade({ kind, ship, goods, amount, price }: GameEvent & { kind: "goodsBought" | "goodsSold" }): void {
        let one = this.#goods.get(goods);
        if (!one) {
            one = { goods: this.#guide.goods[goods]!, bought: 0, spent: 0, sold: 0, earned: 0, cost: 0 };
            this.#goods.set(goods, one);
        }
        const key = `${ship} ${goods}`;
        if (kind === "goodsBought") {
            one.bought += amount;
            one.spent += amount * price;
            this.#average.set(key, price);
            this.add("bought", amount * price);
        } else {
            const cost = amount * (this.#average.get(key) ?? 0);
            one.sold += amount;
            one.earned += amount * price;
            one.cost += cost;
            this.add("sold", amount * price);
            this.add("profit", amount * price - cost);
            this.#profit += amount * price - cost;
        }
    }

    /** He has sailed from one Market to another, over supply ports or not. */
    public arrived(port: PortId, steps: number): void {
        const day = day_now();
        if (this.#left) {
            const key = `${this.#left.port} ${port}`;
            let leg = this.#legs.get(key);
            if (!leg) {
                leg = { from: this.#name_of(this.#left.port), to: this.#name_of(port), times: 0, steps, days: 0, profit: 0 };
                this.#legs.set(key, leg);
            }
            leg.times++;
            leg.days += day - this.#left.day;
            this.#profit = 0;
            this.#arrived_by = leg;
        }
        this.#left = { port, day };
        this.add("stops", 1);
        this.#ports.unshift(port);
        for (let n = 2; n <= LONGEST_LOOP; n++) { // the shortest loop that he has just closed
            if (this.#ports[n] === port) {
                const loop = this.#ports.slice(0, n), first = loop.indexOf(Math.min(...loop) as PortId);
                if (new Set(loop).size === n) {
                    const name = [...loop.slice(first), ...loop.slice(0, first)].reverse().map((one) => this.#name_of(one));
                    const key = [name.at(-1)!, ...name.slice(0, -1)].join(" - ");
                    this.#loops.set(key, (this.#loops.get(key) ?? 0) + 1);
                }
                break;
            }
        }
    }
    #arrived_by: Leg | undefined;
    /** He leaves: what he has earned here belongs to the leg that brought him. */
    public leaves(): void {
        if (this.#arrived_by) {
            this.#arrived_by.profit += this.#profit;
        }
        this.#profit = 0;
        this.#arrived_by = undefined;
    }

    /** He has reached a step in this way; written down the first time. */
    public has_step(step: number, by: StepReached["by"], port?: PortId): void {
        if (!this.#steps.some((one) => one.step === step && one.by === by)) {
            this.#steps.push({ step, by, after: (day_now() - this.#began) / DAYS_IN_A_MONTH, ...(port !== undefined && { port: this.#name_of(port) }) });
        }
    }

    /** At a stop: writes down the months that are over, and how rich he is. */
    public look(goods: number, room: number, title: number): void {
        for (let next; (next = MILESTONES[this.#reached.length]) !== undefined && g.gold + balance() + goods >= next; ) {
            this.#reached.push({ gold: next, after: (day_now() - this.#began) / DAYS_IN_A_MONTH });
        }
        const { trade } = fame_ptr(g.hero_id);
        for (const [i, { fame, level }] of STEPS.entries()) {
            if (i > 0 && trade >= fame) {
                this.has_step(i + 1, "fame");
            }
            if (i > 0 && g.hero.sea_level >= level) {
                this.has_step(i + 1, "level");
            }
        }
        const name = this.#month_name();
        if (name !== this.#name) {
            this.#months.push({
                ...this.#month, name: this.#name, gold: g.gold, bank: balance(), goods, ship_value: active_ships().reduce((sum, slot) => sum + value_of(slot), 0), fleet: active_ships().length, room, title, fame: trade,
                step: own_steps().trade, level: g.hero.sea_level,
            });
            this.#month = nothing();
            this.#name = name;
        }
    }

    public result(goal_after: number | undefined, seconds: number, is_broke: boolean): Result {
        const incomes = [...this.#goods.values()].map(({ earned }) => earned).sort((a, b) => b - a), income = incomes.reduce((sum, earned) => sum + earned, 0);
        let kinds = 0;
        for (let sum = 0; kinds < incomes.length && sum < 0.9 * income; kinds++) {
            sum += incomes[kinds]!;
        }
        const by = <T>(value: (one: T) => number) => (a: T, b: T): number => value(b) - value(a);
        return {
            settings: this.#settings, luck: this.luck, months: this.#months, total: this.#total, goods: [...this.#goods.values()].sort(by((one) => one.earned - one.cost)),
            legs: [...this.#legs.values()].sort(by((leg) => leg.times)), loops: [...this.#loops].map(([ports, times]) => ({ ports, times })).sort(by((loop) => loop.times)),
            purchases: this.purchases, investments: this.investments, revealed: this.revealed, ports_won: this.ports_won, titles: this.titles, steps: this.#steps, wanted: this.wanted, fame_from: this.fame_from, events: Object.fromEntries(this.#events), reached: this.#reached, goal_after,
            diversity: { kinds, first: income > 0 ? incomes[0]! / income : 0 }, is_broke,
            date: date_now(), gold: g.gold + balance(), seconds, thinking: this.thinking,
        };
    }
}
