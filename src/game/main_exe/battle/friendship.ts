// What the nations think of the hero after a battle (battle.md section 9, "Fame and friendship"). He does his country a favour if he has its letter of marque and beats somebody
// whom it doesn't like. Against a friend of his country, or a fleet of his own, he loses friends at home, and in the end his title and his country.
import { g } from "../../gen/globals.ts";
import type { NationId } from "../../gen/ids.ts";
import { NATION_NONE } from "../../gen/limits.ts";
import type { Fame } from "../../gen/types.ts";
import { rand_n, uint_min } from "../../kl/math.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { mul16, s16, u16, u8, udiv16 } from "../../x86/int.ts";
import { LETTERS_OF_MARQUE } from "../core/documents.ts";
import { find_in_inventory } from "../core/lists.ts";
import { text_print_message } from "../core/messages.ts";
import { fame_ptr, nation_ptr, person_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { job } from "../port/job.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ui_window_close } from "../ui/window.ts";
import { nation_of } from "../world/fleets.ts";
import { note_window } from "./box.ts";
import { enemy_commander, is_good_outcome } from "./units.ts";

/** How the hero's country looks at a battle against a fleet of another one. From `unloved` on only with a letter of marque; the last one that fits counts. */
export const Privateer = {
    no_letter: 0,
    /** He has the letter, and the two countries are neither friends nor enemies. */
    neutral: 1,
    /** The friendship between them is 40 or less. */
    unloved: 2,
    /** The other country blocks the hero's. */
    blockade: 3,
    /** It's the country that the hero's has chosen as its enemy. */
    enemy: 4,
    /** The friendship is 60 or more. */
    friend: 5,
    ally: 6,
} as const;

const BLOCKADE = 0x10, ALLIED = 0x20; // nation_t.diplomacy
const COOL = 40, WARM = 60; // nation_t.friendship

const heros_nation = (): NationId => u8(g.hero.nation_flags & 0x0F);
const enemys_nation = (): NationId => nation_of(person_ptr(enemy_commander()).fleet);

/** See Privateer. It depends on the friendship between the countries, which the battle itself makes worse. @addr 0FC4:0000 */
export function battle_diplomatic_class(): u8 {
    const [own, enemys] = [heros_nation(), enemys_nation()];
    const [own_nation, enemys_nation_] = [nation_ptr(own), nation_ptr(enemys)];
    const is_pirate = own === NATION_NONE; // the next item after the six letters is the Tax Free Permit of Portugal
    if (find_in_inventory(u8(LETTERS_OF_MARQUE + own)) === -1 || is_pirate && opt.permit_as_marque) {
        return Privateer.no_letter;
    }
    if (own_nation.diplomacy(enemys) & ALLIED) {
        return Privateer.ally;
    }
    const friendship = own_nation.friendship(enemys);
    if (friendship >= WARM) {
        return Privateer.friend;
    }
    if (own_nation.enemy === enemys) {
        return Privateer.enemy;
    }
    if (enemys_nation_.diplomacy(own) & BLOCKADE) {
        return Privateer.blockade;
    }
    return friendship <= COOL ? Privateer.unloved : Privateer.neutral;
}

/** How much the hero gains at home, and how much he loses with the enemy's country (in thirtieths). */
interface Effect {
    readonly home: s16;
    readonly enemy: u8;
}
/** By Privateer. */
const EFFECTS: readonly Effect[] = [
    { home: 1, enemy: 30 },
    { home: 1, enemy: 30 },
    { home: 2, enemy: 10 },
    { home: 3, enemy: 6 },
    { home: 4, enemy: 3 },
    { home: -1, enemy: 90 },
    { home: -1, enemy: 60 },
];

const LIKED_MOST = 200; // fame_t.nation_fame
/** The hero has fought against his own country. Up to here it exiles him, or takes his title away. */
const EXILE = 40, SHAME = 70;
const Say = { exiled: 568, title_lost: 569 } as const; // MESSAGE.DAT

/** A nation likes the hero so much less, but not less than nothing. */
function like_less(fame: Fame, nation: NationId, by: u16): void {
    fame.set_nation_fame(nation, u8(fame.nation_fame(nation) - uint_min(by, fame.nation_fame(nation))));
}

/** The job of the Guild or the mission of the ruler is over, too. */
function lose_job(): void {
    const { chapter } = job;
    g.snr_shared.subsection = 0;
    g.snr_shared.section = 0;
    job.mission &= 0xF8;
    if (chapter !== 0) {
        gameEvent?.({ kind: "jobEnded", job: chapter });
    }
}

/** His own country says what it thinks of the hero. */
function tell(message: u16): void {
    note_window();
    text_print_message(message);
    ui_wait_key_caret();
    ui_window_close();
}

/** The hero has fought against a fleet of his own country: if it likes him too little now, he isn't one of its people any more, or at least has no title. */
function punish(fame: Fame, own: NationId): void {
    if (fame.nation_fame(own) <= EXILE) {
        tell(Say.exiled);
        fame.title = 0;
        g.hero.nation_flags = u8(g.hero.nation_flags & 0xF0 | NATION_NONE);
        gameEvent?.({ kind: "exiled", nation: own });
        lose_job();
    } else if (fame.title !== 0 && fame.nation_fame(own) <= SHAME) {
        tell(Say.title_lost);
        gameEvent?.({ kind: "titleLost", nation: own, title: fame.title });
        fame.title = 0;
        lose_job();
    }
}

/**
 * After a battle that the hero has won, or from which the enemy has fled, also if a story has cancelled it: first his country and the enemy's like each other less, then both change
 * their mind about the hero. @addr 0FC4:0BA5
 */
export function battle_friendship_update(): void {
    if (!is_good_outcome()) {
        return;
    }
    const [own, enemys] = [heros_nation(), enemys_nation()];
    const own_nation = nation_ptr(own);
    const friendship = own_nation.friendship(enemys);
    own_nation.set_friendship(enemys, u8(friendship - uint_min(u16(rand_n(5) + 3), friendship)));
    nation_ptr(enemys).set_friendship(own, own_nation.friendship(enemys));

    const fame = fame_ptr(g.hero_id);
    const before = new Map([enemys, own].map((nation) => [nation, fame.nation_fame(nation)]));
    const { home, enemy } = EFFECTS[battle_diplomatic_class()]!;
    const against_own = own === enemys;
    if (enemys !== NATION_NONE) {
        like_less(fame, enemys, udiv16(u16(mul16(u16(rand_n(5) + 10), enemy)), 30));
    }
    if (own !== NATION_NONE) {
        if (against_own) {
            like_less(fame, own, u16(rand_n(5) + 10)); // once more
        } else if (home > 0) {
            fame.set_nation_fame(own, u8(uint_min(LIKED_MOST, u16(mul16(u16(rand_n(5) + 5), u16(home)) + fame.nation_fame(own)))));
        } else {
            like_less(fame, own, u16(mul16(u16(rand_n(5) + 5), u16(-home))));
        }
    }
    for (const [nation, was] of before) {
        if (fame.nation_fame(nation) !== was) {
            gameEvent?.({ kind: "friendshipChanged", nation, by: s16(fame.nation_fame(nation) - was) });
        }
    }
    if (against_own && own !== NATION_NONE) {
        punish(fame, own);
    }
}
