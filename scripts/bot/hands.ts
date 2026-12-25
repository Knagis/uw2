// The bot's hands: how a script answers what the game asks. The actions in the other files of this folder are made of these; a trader uses the actions.
//
// Everything is a generator, because the game runs meanwhile: `yield* enter(h, Building.market)`. `h.now` is always the question that hasn't been answered yet.
import { g } from "../../src/game/gen/globals.ts";
import type { GameEvent } from "../../src/game/machine/game_events.ts";
import { Building, town_building_at_player } from "../../src/game/main_exe/port/town.ts";
import { TITLE_MENU } from "../../src/game/main_exe/core/title.ts";
import { type Answer, Keys, type Question, Stuck } from "./device.ts";
import type { Script } from "./game.ts";
import { has_door, is_door_blocked, stand_before, way_to } from "./street.ts";
import { is_open } from "../../src/game/main_exe/port/doors.ts";

/** Items of YES / NO. */
const YES = 0, NO = 1;

export type Menu = Question & { readonly kind: "menu" };

/** What a question that no action expects is answered with: a story's, a mate's, an enemy's. */
export type Interrupt = (h: Hands) => Script;

export class Hands {
    /** What the game waits for. */
    public now!: Question;
    /** Answers what comes between; see handle_interrupts in interrupts.ts. */
    public readonly interrupt: Interrupt;
    /** What has happened since somebody has looked last (game_events.ts). A trader can empty it. */
    public readonly events: GameEvent[] = [];

    public constructor(interrupt: Interrupt) {
        this.interrupt = interrupt;
    }

    /** Gives this answer; afterwards `now` is the next question. */
    public *answer(answer: Answer): Script {
        this.now = yield answer;
    }

    /** Answers everything that comes between until the game asks what is wanted. */
    public *until(is_wanted: (question: Question) => boolean): Script {
        while (!is_wanted(this.now)) {
            yield* this.interrupt(this);
        }
    }

    /** The question of a menu, which must be there now. */
    #menu(what: string, is_it: (menu: Menu) => boolean): Menu {
        if (this.now.kind !== "menu" || !is_it(this.now)) {
            throw new Stuck(`${what} was expected, not ${describe(this.now)}`);
        }
        return this.now;
    }

    /** Is this menu of MENU.DAT open? */
    public sees_menu(menu: number): boolean {
        return this.now.kind === "menu" && this.now.menu === menu;
    }
    public sees_list(list: number): boolean {
        return this.now.kind === "menu" && this.now.list === list;
    }
    public get sees_yes_no(): boolean {
        return this.now.kind === "menu" && this.now.yes_no === true;
    }
    public get sees_number(): boolean {
        return this.now.kind === "number";
    }
    public get sees_name(): boolean {
        return this.now.kind === "name";
    }
    /** How many items the menu or the list has that is open; 0: none is. */
    public get items(): number {
        return this.now.kind === "menu" ? this.now.focus.count : 0;
    }

    /** Chooses an item of this menu of MENU.DAT. */
    public *choose(menu: number, item: number): Script {
        this.#menu(`menu ${menu}`, (m) => m.menu === menu);
        yield* this.answer({ item });
    }
    /** Chooses the entry of a list (g.list_result) in a list of this kind (ui/list.ts, List). False: it isn't there, and nothing has been chosen. */
    public *choose_in_list(list: number, entry: number): Script<boolean> {
        const { focus } = this.#menu(`list ${list}`, (m) => m.list === list);
        for (let row = 0; row < focus.count; row++) {
            if (g.list_result(row) === entry) {
                yield* this.answer({ item: row });
                return true;
            }
        }
        return false;
    }
    /** Chooses an item of a grid, e.g. a table on the parchment. */
    public *choose_in_grid(item: number, columns: number): Script {
        this.#menu("a grid", (m) => m.menu === undefined && m.list === undefined && !m.yes_no);
        yield* this.answer({ item, columns });
    }
    public *say(yes: boolean): Script {
        this.#menu("YES / NO", (m) => m.yes_no === true);
        yield* this.answer({ item: yes ? YES : NO });
    }
    /** Enters a number; more than the pad takes would be asked again and again. */
    public *enter_number(number: number): Script {
        if (this.now.kind !== "number") {
            throw new Stuck(`the number pad was expected, not ${describe(this.now)}`);
        }
        if (number < 0 || number > g.numpad_max) {
            throw new Stuck(`${number} is more than ${g.numpad_max}`);
        }
        yield* this.answer({ number });
    }
    /** Esc, until this menu is there. */
    public *back_to(menu: number): Script {
        for (let tries = 0; !this.sees_menu(menu); tries++) {
            if (tries === 20 || this.now.kind === "street" || this.now.kind === "sea") {
                throw new Stuck(`no way back to menu ${menu} from ${describe(this.now)}`);
            }
            yield* this.answer({ key: Keys.esc });
        }
    }

    /** From the title menu: the saved game in this slot (0 = the first). */
    public *load(slot = 0): Script {
        this.now = yield undefined;
        yield* this.choose(TITLE_MENU, 0);
        yield* this.choose_in_grid(slot, 1);
        yield* this.say(true);
    }

    /**
     * The hero goes into this building of the port, from the street or from another building. True: its menu is there. False: there is no such building, it's closed, he can't get there, or he was sent
     * away; in the last case the time of a visit has passed. As for a player, the visit costs its 2 to 4 steps of 20 minutes when he leaves.
     */
    public *enter(building: number): Script<boolean> {
        yield* this.leave();
        if (!has_door(building) || !is_open(building, g.time_tick) || way_to(building) === undefined) {
            return false;
        }
        const menu = MENU_OF[building]!;
        const day = `${g.date.month} ${g.date.day}`, tick = g.time_tick;
        for (let tries = 0; tries < 5000; tries++) {
            if (is_door_blocked(building)) { // by a walker; he goes on if the hero isn't in his way
                stand_before(tries % 2 === 0 && building !== Building.harbor ? Building.harbor : Building.lodge);
                yield* this.answer(undefined);
                continue;
            }
            stand_before(building);
            yield* this.answer({ key: Keys.up });
            yield* this.until((now) => now.kind === "street" || now.kind === "sea" || (now.kind === "menu" && now.menu !== undefined && menu.includes(now.menu)));
            if (this.now.kind === "menu") {
                return true;
            }
            if (g.time_tick !== tick || `${g.date.month} ${g.date.day}` !== day || town_building_at_player() === building) {
                return false;
            }
        }
        throw new Stuck(`no way through the door of building ${building}`);
    }

    /** Out of a building, into the street. */
    public *leave(): Script {
        for (let tries = 0; this.now.kind !== "street"; tries++) {
            if (tries === 30 || this.now.kind === "sea") {
                throw new Stuck(`no way to the street from ${describe(this.now)}`);
            }
            if (this.now.kind === "menu" && this.now.menu !== undefined && ALL_MENUS.has(this.now.menu)) {
                yield* this.answer({ key: Keys.esc });
            } else {
                yield* this.interrupt(this);
            }
        }
    }
}

/** In the street: Navigation > Options > Save, into this slot (0 = the first). It takes no time in the game. */
export function* save(h: Hands, slot = 0): Script {
    yield* h.answer({ key: Keys.f4 });
    yield* h.choose(NAVIGATION, 7);
    yield* h.choose(OPTIONS, 1);
    yield* h.choose_in_grid(slot, 1);
    yield* h.say(true);
    yield* h.back_to(OPTIONS);
    yield* h.back_to(NAVIGATION);
    yield* h.answer({ key: Keys.esc });
}
/** The menu Navigation with "Sail" in place of "Anchor", as in every port, and Options. */
const NAVIGATION = 46, OPTIONS = 20;

/** The menus of the buildings in MENU.DAT, in the order of their numbers (port/town.ts, Building). The Harbor of a supply port has its own. */
export const MenuOf = { market: 6, pub: 15, shipyard: 22, harbor: 9, supply_port: 57, lodge: 4, palace: 16, guild: 1, collector: 24, cartographer: 25, bank: 0, item_shop: 5, church: 7, fortune: 17 } as const;
const MENU_OF: readonly (readonly number[])[] = [
    [MenuOf.market], [MenuOf.pub], [MenuOf.shipyard], [MenuOf.harbor, MenuOf.supply_port], [MenuOf.lodge], [MenuOf.palace], [MenuOf.guild], [MenuOf.collector, MenuOf.cartographer], [MenuOf.bank],
    [MenuOf.item_shop], [MenuOf.church], [MenuOf.fortune],
];
const ALL_MENUS: ReadonlySet<number> = new Set(MENU_OF.flat());

export function describe(question: Question): string {
    if (question.kind !== "menu") {
        return question.kind;
    }
    const { menu, list, yes_no, focus } = question;
    const what = menu !== undefined ? `menu ${menu}` : list !== undefined ? `list ${list}` : yes_no ? "YES / NO" : "a grid";
    return `${what} with ${focus.count} items, the cursor on "${focus.label?.text ?? focus.item}"`;
}
