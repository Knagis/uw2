// A duel as a scene (docs/port/architecture.md 12.1 G10): who fights, with what, where they stand and what they do. An HD renderer draws the fight from this and needs none of the
// drawing operations.
import { g } from "../../gen/globals.ts";
import type { ItemId, PersonId } from "../../gen/ids.ts";
import { ID_NONE } from "../../gen/limits.ts";
import { type DrawContext, gfxContext } from "../../machine/gfx_trace.ts";
import { host } from "../../machine/host.ts";
import { sceneShown } from "../../machine/scene_trace.ts";
import { imul16, type s16, type u16, type u8 } from "../../x86/int.ts";
import { id_of_person } from "../core/tables.ts";
import { duel_arms, duel_histories, duel_opponent, duel_points, hero_attacks, type Move, moves_of } from "./duel_rules.ts";

// ------------------------------------------------------------ what is on the screen
/** A fencer as he was drawn. */
export interface ShownFencer {
    /** Column of 8 pixels of the strip, and row, where his picture of 24 x 120 begins. */
    readonly column: s16;
    readonly row: s16;
    /** See duel_draw_frame. */
    readonly frame: s16;
}

/** What the drawing functions have put on the screen; what is in memory has sometimes changed already. */
class ShownInDuel {
    #hero: ShownFencer | undefined;
    #foe: ShownFencer | undefined;
    #damage: { readonly of_hero: boolean; readonly points: u16 } | undefined;

    public fencers(hero: ShownFencer, foe: ShownFencer): void {
        [this.#hero, this.#foe] = [hero, foe];
    }
    /** Beside whose points a number in red stands. Undefined: it's gone. */
    public set_damage(damage: { readonly of_hero: boolean; readonly points: u16 } | undefined): void {
        this.#damage = damage;
    }
    public get hero(): ShownFencer | undefined {
        return this.#hero;
    }
    public get foe(): ShownFencer | undefined {
        return this.#foe;
    }
    public get damage(): { readonly of_hero: boolean; readonly points: u16 } | undefined {
        return this.#damage;
    }
}
/** @unsaved no snapshot is taken during a duel */
export const shown_in_duel = new ShownInDuel();

/**
 * Option duel_hero_pictures: the opponent is one of the six heroes and is drawn with his own pictures, turned round; g.duel_anim_file2 is his archive. duel_draw_screen decides it for the
 * whole duel.
 * @unsaved no snapshot is taken during a duel, and each one sets it again
 */
export const foe_pictures = { of_hero: false };

// ------------------------------------------------------------ the context of drawing operations
/** What is known about everything that is drawn during a duel. */
export interface DuelContext extends DrawContext {
    readonly scene: "duel";
    readonly at_sea: boolean;
}

/** Everything that `run` draws belongs to the duel. */
export function in_duel(run: () => void): void {
    const context: DuelContext = { scene: "duel", at_sea: g.cur_port === ID_NONE };
    gfxContext.during(context, run);
}

// ------------------------------------------------------------ the description
const ATTACKS = ["thrust", "slash", "strike"] as const, DEFENCES = ["parry", "block", "dodge"] as const;
const STANDS = [["stands", 0], ["stands", 1], ["is hit", 0], ["is down", 0], ["cheers", 0], ["cheers", 1]] as const;
type Doing = typeof STANDS[number][0] | typeof ATTACKS[number] | typeof DEFENCES[number];

export interface DuelFencer {
    readonly person: PersonId;
    /** ID_NONE: nothing. */
    readonly weapon: ItemId;
    readonly armour: ItemId;
    /** 0 straight or none, 1 fencing, 2 curved, 3 heavy: which picture of a weapon he has. */
    readonly weapon_family: u8;
    /**
     * Whose pictures he has: "own" those of the hero `person` (IAP1 to 6.LZW, the opponent's turned round to look right), "captain" those of the common captain (IAE1.LZW), as every
     * opponent in the original.
     */
    readonly pictures: "own" | "captain";
    /** 0 to 200, both together 200. While a strike is shown that hits, they have already changed. */
    readonly points: u16;
    /** What he does. Who stands and changes between the steps 0 and 1 walks. */
    readonly doing: Doing;
    /** Which picture of that: 0 or 1, for attacks and defences 0 to 2. */
    readonly step: number;
    /** The corner of his picture of 192 x 120 pixels, in pixels of the strip on which they fight. That of a body or a weapon has its place inside. */
    readonly x: number;
    readonly y: number;
    /** The points that he has just lost, as long as they are on the screen; they blink. */
    readonly loses: u16 | undefined;
}

export interface DuelScene {
    readonly scene: "duel";
    /** When this is true; the same clock for all scenes. */
    readonly tick: number;
    /** On a ship, where something is in front of the fencers at both ends of the strip; else in a port. */
    readonly at_sea: boolean;
    /** The strip of 384 x 120 pixels on which they fight: where it is in the picture of 640 x 480, and its entry in DATA1.LZW. */
    readonly strip: { readonly x: number; readonly y: number; readonly entry: number };
    /** The hero stands on the right and comes from there, his opponent on the left. */
    readonly hero: DuelFencer;
    readonly foe: DuelFencer;
    /** Who attacks in this exchange. */
    readonly attacker: "hero" | "foe";
}

const FIRST_OF_MOVE = 6;
const STRIP = { x: 128, y: 216 } as const;

function doing(frame: s16, move: Move, attacks: boolean): readonly [Doing, number] {
    return STANDS[frame] ?? [(attacks ? ATTACKS : DEFENCES)[move], frame - FIRST_OF_MOVE];
}

/** What a duel shows now. `tick` is put in as it is. Undefined before its first picture. */
export function duel_scene(tick: number): DuelScene | undefined {
    const { hero, foe, damage } = shown_in_duel;
    if (!hero || !foe) {
        return undefined;
    }
    const [arms, points, histories, attacks] = [duel_arms(), duel_points(), duel_histories(), hero_attacks()];
    const describe = (who: "hero" | "foe", { column, row, frame }: ShownFencer): DuelFencer => {
        const is_hero = who === "hero";
        const { weapon, armour, family } = arms[who];
        const [what, step] = doing(frame, moves_of(histories[who]).move, attacks === is_hero);
        return {
            person: id_of_person(is_hero ? g.hero : duel_opponent()), pictures: is_hero || foe_pictures.of_hero ? "own" : "captain", weapon, armour, weapon_family: family,
            points: points[who], doing: what, step, x: imul16(8, column), y: row,
            loses: damage?.of_hero === is_hero ? damage.points : undefined,
        };
    };
    const at_sea = g.cur_port === ID_NONE;
    return { scene: "duel", tick, at_sea, strip: { ...STRIP, entry: at_sea ? 0 : 1 }, hero: describe("hero", hero), foe: describe("foe", foe), attacker: attacks ? "hero" : "foe" };
}

/** A picture of the duel is complete. */
export function show_duel(): void {
    const scene = sceneShown && duel_scene(host.irq0);
    if (scene) {
        sceneShown?.(scene);
    }
}
