// One run of the trader: settings in, result out.
//   node scripts/bot/trader/run.ts [seed=1] [months=24] [goal=2000000] [simplicity=1] [options=a,b] [limits=purse:200,one_kind:0.25] [forbidden=Istanbul-Athens,...] [invests=no] [titles=always] [jobs=200] [debts=no] [payback=4] [blind=yes] [json=file]
import { readFileSync, writeFileSync } from "node:fs";
import { g } from "../../../src/game/gen/globals.ts";
import type { PortId } from "../../../src/game/gen/ids.ts";
import { setGameListener } from "../../../src/game/machine/game_events.ts";
import { type OptionId, OPTION_TEXTS, setOption } from "../../../src/game/main_exe/options.ts";
import { market_month, market_sizes } from "../../../src/game/main_exe/port/market_month.ts";
import type { u32, u8 } from "../../../src/game/x86/int.ts";
import { balance } from "../bank.ts";
import { last_words, play, savesNow, type Script, Stuck } from "../game.ts";
import { Hands, save } from "../hands.ts";
import { handle_interrupts } from "../interrupts.ts";
import { START } from "../make_start.ts";
import { type Guide, read_guide } from "./guide.ts";
import { month_now } from "./memory.ts";
import { day_now, Diary, type Result } from "./result.ts";
import { DEFAULTS, type Limits, type Settings, sizes_of, USUAL_LIMITS } from "./settings.ts";
import { Broke, Trader } from "./trader.ts";

/** Different numbers from one seed; the numbers of the game itself begin with the first. */
const draw = (seed: number, n: number): number => {
    let x = Math.imul(seed + 0x9E3779B9 * (n + 1), 0x85EBCA6B);
    x = Math.imul(x ^ (x >>> 13), 0xC2B2AE35);
    return (x ^ (x >>> 16)) >>> 0;
};
const LUCKS = 101;
/** The debts of Ali: "Maybe you could return my money now"; and Pietro, who wants to borrow some. */
const WANTS_MONEY = /money|pay(ing)? me back/i;
/** So often he goes on from a save. More would mean that he can't get away from where he is. */
const MOST_LIVES = 400;
/** After so many defeats from the same save he goes back to the one before; he keeps so many. */
const MOST_TRIES = 5, KEPT_SAVES = 8;

/** The game as he has saved it in a port, and what he knew then. */
interface Saved {
    readonly file: Uint8Array;
    readonly known: ReturnType<Trader["save"]>;
    /** What the file hasn't yet: what the Markets have paid and sold this month. */
    readonly markets: ReturnType<typeof market_month.save>;
    readonly day: number;
}

/** Plays until the time is over or the goal is reached. */
export function run(settings: Partial<Settings>): Result {
    const all: Settings = { ...DEFAULTS, ...settings }, began = performance.now();
    for (const option of Object.keys(OPTION_TEXTS) as OptionId[]) {
        setOption(option, all.options.includes(option));
    }
    Object.assign(market_sizes, sizes_of(all.limits));
    let guide: Guide | undefined, diary: Diary | undefined, trader: Trader | undefined, first_month = 0, goal_after: number | undefined, is_done = false;
    const saves: Saved[] = [];
    let tries = 0, voyages = 0, last_day = 0, result: Result | undefined;
    const is_over = (): boolean => {
        if (all.goal !== undefined && goal_after === undefined && g.gold + balance() >= all.goal) {
            goal_after = month_now() - first_month + (g.date.day + 1) / 30;
        }
        return is_done = goal_after !== undefined || month_now() - first_month >= all.months;
    };
    for (let life = 0; !is_done; life++) {
        const died_on = last_day;
        if (tries++ === MOST_TRIES && saves.length > 1) { // nobody gets out of there alive
            saves.pop();
            tries = 1;
        }
        const from = saves.at(-1);
        if (life === MOST_LIVES) {
            throw new Stuck("he loses again and again");
        }
        const h = new Hands(function* (hands): Script {
            if (hands.sees_yes_no && WANTS_MONEY.test(last_words()) && trader?.pays_debts()) {
                yield* hands.say(true);
                trader.has_paid_debt();
            } else {
                yield* handle_interrupts(hands);
            }
        });
        setGameListener((event) => {
            diary?.hear(event, g.hero_id);
            trader?.hear(event);
            last_day = day_now();
        });
        const write_down = (is_broke: boolean): void => {
            result = diary!.result(goal_after, (performance.now() - began) / 1000, is_broke);
        };
        try {
            play(from?.file ?? readFileSync(START), (function* (): Script {
                yield* h.load();
                g.rand_state = draw(all.seed, life) as u32;
                if (!from) {
                    g.hero.luck = (draw(all.seed, -1) % LUCKS) as u8;
                    guide = read_guide();
                    diary = new Diary(guide, all);
                    diary.luck = g.hero.luck;
                    first_month = month_now();
                    trader = new Trader(h, guide, all, diary, function* (one): Script {
                        yield* save(one.hands);
                        const saved = { file: savesNow().slice(), known: one.save(), markets: market_month.save(), day: day_now() };
                        if (one.voyages > voyages) { // he has got here since the last one
                            tries = 0;
                            saves.push(saved);
                            saves.splice(0, saves.length - KEPT_SAVES);
                        } else {
                            saves.splice(-1, 1, saved);
                        }
                        ({ voyages } = one);
                    }, is_over);
                } else {
                    market_month.restore(from.markets);
                    trader!.continue_with(h, from.known);
                    diary!.add("days_lost", Math.max(0, died_on - from.day));
                    diary!.add("game_overs", 1);
                }
                yield* trader!.play();
                write_down(false);
            })(), { blind: all.blind });
        } catch (error) {
            if (!(error instanceof Broke)) {
                throw error;
            }
            write_down(true);
            is_done = true;
        } finally {
            setGameListener(undefined);
        }
    }
    return result!;
}

const numbers: readonly string[] = ["seed", "months", "goal", "simplicity", "payback", "jobs"], switches: readonly string[] = ["invests", "blind", "debts"];
/** Settings as words, e.g. "seed=3 forbidden=Istanbul-Athens". */
export function settings_of(words: readonly string[], port: (name: string) => PortId): Partial<Settings> {
    return Object.fromEntries(words.map((word) => {
        const [name = "", value = ""] = word.split("=");
        if (numbers.includes(name)) {
            return [name, Number(value)];
        }
        if (switches.includes(name)) {
            return [name, value === "yes"];
        }
        if (name === "titles") {
            if (value !== "never" && value !== "when_they_pay" && value !== "always") {
                throw new Error(`titles: never, when_they_pay or always, not ${value}`);
            }
            return [name, value];
        }
        if (name === "options") {
            return [name, value.split(",").filter((option) => option !== "")];
        }
        if (name === "limits") {
            return [name, Object.fromEntries(value.split(",").filter((one) => one !== "").map((one) => {
                const [size = "", n = ""] = one.split(":");
                if (!(size in USUAL_LIMITS) || !(Number(n) >= 0) || n === "") {
                    throw new Error(`limits: ${Object.keys(USUAL_LIMITS).join(":n, ")}:n, not ${one}`);
                }
                return [size, Number(n)];
            })) satisfies Partial<Limits>];
        }
        if (name === "forbidden") {
            return [name, value.split(",").filter((loop) => loop !== "").map((loop) => loop.split("-").map(port))];
        }
        throw new Error(`there is no setting ${name}`);
    }));
}
/** The number of a port by its name in the game. */
export function port_named(name: string): PortId {
    let found: PortId | undefined;
    const h = new Hands(function* () {});
    play(readFileSync(START), (function* (): Script {
        yield* h.load();
        found = read_guide().ports.find((port) => port.name === name)?.id;
    })());
    if (found === undefined) {
        throw new Error(`there is no port ${name}`);
    }
    return found;
}

if (import.meta.main) {
    const words = process.argv.slice(2), file = words.find((word) => word.startsWith("json="))?.slice(5);
    const result = run(settings_of(words.filter((word) => !word.startsWith("json=")), port_named));
    if (file !== undefined) {
        writeFileSync(file, JSON.stringify(result));
    }
    for (const { name, gold, goods, ship_value, fleet, room, stops, days_at_sea, nights, invested, battles, game_overs, title } of result.months) {
        console.log(`${name} gold ${String(gold).padStart(9)} goods ${String(goods).padStart(8)} ships ${fleet} (${room}, ${ship_value}) stops ${stops} sea ${days_at_sea.toFixed(0)} nights ${nights} invested ${invested} battles ${battles} over ${game_overs} title ${title}`);
    }
    const { goods, legs, loops, purchases, investments, revealed, ports_won, titles, events, total, luck, seconds, thinking, date, gold } = result;
    console.log(`${date} ${result.is_broke ? "BROKE " : ""}gold ${gold} luck ${luck}, ${seconds.toFixed(1)} s, thinking ${thinking.toFixed(1)} s`, total);
    console.log("goods:", goods.slice(0, 10).map((one) => `${one.goods} ${Math.round((one.earned - one.cost) / 1000)}k`).join(", "));
    console.log("legs:", legs.slice(0, 12).map((leg) => `${leg.from}-${leg.to} ${leg.times} (${(leg.days / leg.times).toFixed(1)} d, ${Math.round(leg.profit / leg.times)})`).join(", "));
    console.log("loops:", loops.slice(0, 8).map((loop) => `${loop.ports} ${loop.times}`).join(", "));
    console.log("ships:", purchases.map((one) => `${one.date} ${one.ship} ${one.price} ${one.port}`).join(", "));
    console.log("invested:", investments.map((one) => `${one.date} ${one.port} ${one.gold} for ${one.why}`).join(", "), "won:", ports_won.map((one) => one.port).join(", "), "titles:", JSON.stringify(titles), "revealed", JSON.stringify(revealed));
    console.log(events);
}
