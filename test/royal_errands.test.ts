// Option `royal_missions` (decomp repo, docs/port/royal_missions.md), part 2: the ruler's letter and his treaty. Which town the hero has to see beside the other ruler, what each of them says at each stop, and
// what the Guild, the waitress, the journal, a saved game and the story script make of it.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { Script } from "../scripts/bot/game.ts";
import { type Hands, MenuOf, save } from "../scripts/bot/hands.ts";
import { meet_ruler } from "../scripts/bot/palace.ts";
import { g } from "../src/game/gen/globals.ts";
import type { NationId, PortId } from "../src/game/gen/ids.ts";
import { NOBLE_KING_FIRST, PORT_SUPPLY_FIRST } from "../src/game/gen/limits.ts";
import { setTextShown } from "../src/game/machine/text_trace.ts";
import { fame_ptr, nation_ptr, noble_ptr, port_economy_ptr, port_ptr } from "../src/game/main_exe/core/tables.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { set_bank_balance } from "../src/game/main_exe/port/bank.ts";
import { Job, job } from "../src/game/main_exe/port/job.ts";
import { level_of_way } from "../src/game/main_exe/port/job_offers.ts";
import { palace_cmd_meet_ruler } from "../src/game/main_exe/port/palace.ts";
import { guild_helps_with_errand, is_errand_waited_for, next_stop } from "../src/game/main_exe/port/royal_errands.ts";
import { type Errand, royal } from "../src/game/main_exe/port/royal_terms.ts";
import { Building, town_load_entrances } from "../src/game/main_exe/port/town.ts";
import { waitress_job_info } from "../src/game/main_exe/port/waitress.ts";
import { STORY_HERE } from "../src/game/main_exe/story/script.ts";
import { snr_match_shared_route } from "../src/game/main_exe/story/stories.ts";
import { ways_from } from "../src/game/main_exe/world/sea_distance.ts";
import { DAYS_THERE, OWN_TOWNS, royal_level } from "../src/game/shared/rules.ts";
import { readExtras, writeExtras } from "../src/game/shared/save_extras.ts";
import type { s32, u16, u8 } from "../src/game/x86/int.ts";
import { game, journal_entries, listen, move_to, options_off, port_called, port_name, text_at } from "./bot_game.ts";
import { NOON, some_seeds } from "./guild_game.ts";
import { before_ruler, fame, has_fame, has_mission, NO, OFFER, scene, YES } from "./ruler_game.ts";
import { at_home, FAME, is_asked, journal } from "./ruler_town.ts";

const { royal_letter: LETTER, treaty: TREATY } = Job;
type Kind = Errand["kind"];
const HALF = [2250, 1500, 20_000];
const KNOWN = 0x10, HIDDEN = 0x20, CONTROLLER = 7; // port_t.flags
const FILE = 319_591;
const NATIONS = [0, 1, 2, 3, 4, 5] as const;
const ON = ["royal_missions", "journal_jobs"] as const, OFF = ["journal_jobs"] as const;

afterEach(() => {
    options_off();
    setOption("royal_missions", false);
    setTextShown(undefined);
});

const title = (): number => fame_ptr(g.hero_id).title;
const own = (): NationId => g.hero.nation_flags & 7;
const capital_of = (nation: number): PortId => nation_ptr(nation as NationId).capital_port;
const errand = (): Errand => {
    assert.ok(royal.errand, "he is on such a mission");
    return royal.errand;
};
type Said = ReturnType<typeof scene>;
const words = ({ questions, last_words }: Said): string => [...questions.map((question) => question.words), last_words].join(" | ");

/** Meet Ruler in this port. */
function meets(port: PortId, answers: readonly boolean[] = []): string {
    g.cur_port = port;
    g.cur_port_economy = port_economy_ptr(port);
    const nation = NATIONS.find((one) => capital_of(one) === port);
    assert.ok(nation !== undefined);
    g.palace_ruler = noble_ptr(NOBLE_KING_FIRST + nation as u8);
    return words(scene(answers, palace_cmd_meet_ruler));
}
/** The hero before his own ruler with the option on; he is offered a letter or a treaty. */
function before(kind: Kind, title_now = 1, seed = 1, hero = 0): void {
    setOption("royal_missions", true);
    before_ruler(kind, OFFER, hero as u8);
    royal.forget();
    has_fame(FAME);
    fame_ptr(g.hero_id).title = title_now as u8;
    g.set_snr_shared_vars(31 as u16, seed as u16);
}
/** And says YES. Returns what was said. */
function agrees(kind: Kind, title_now = 1, seed = 1, hero = 0): string {
    before(kind, title_now, seed, hero);
    return meets(g.cur_port, [YES]);
}
/** At the door of a Guild: what it says, or nothing. */
function guild_of(port: PortId): string {
    g.cur_port = port;
    if (!is_errand_waited_for(Building.guild)) {
        return "";
    }
    assert.equal(is_errand_waited_for(Building.market), false);
    g.snr_shared.set_vars(STORY_HERE, 0 as u16);
    const said = words(scene([], () => {
        snr_match_shared_route(port, Building.guild);
        guild_helps_with_errand();
    }));
    assert.equal(g.snr_shared.vars(STORY_HERE), 1, "the hero's own story waits");
    return said;
}
const home = (): PortId => g.hero_fleet.home_port;
const abroad = (): PortId => capital_of(errand().about);
const town = (): PortId => {
    const { town: is_named } = errand();
    assert.ok(is_named !== undefined);
    return is_named;
};
const friendship = (one: number, other: number): number[] => [nation_ptr(one as NationId).friendship(other as u16), nation_ptr(other as NationId).friendship(one as u16)];

// ------------------------------------------------------------ which town
const far = new Map<PortId, readonly number[]>();
/** ways_from, which takes its time, once for each capital. */
function ways(port: PortId): readonly number[] {
    const known = far.get(port) ?? ways_from(port);
    far.set(port, known);
    return known;
}
/** The three legs of the voyage, in tenths of a day. */
function voyage(): { readonly first: number; readonly all: number } {
    const from_home = ways(home()), from_abroad = ways(abroad());
    const first = errand().kind === LETTER ? from_home[town()]! : from_abroad[town()]!;
    return { first, all: from_home[town()]! + from_abroad[town()]! + from_home[abroad()]! };
}

test("the town: as far as the letters of the level, never hidden nor one of the two capitals, a voyage of 2.5 times the longest way at most; a letter is never with the other ruler's own people, a treaty is read out there if enough of their towns fit", () => {
    for (const kind of [LETTER, TREATY] as const) {
        for (const hero of [0, 2, 5]) { // from Lisbon, London, Istanbul
            const nations = new Set<number>();
            for (const [i, title_now] of [1, 3, 5, 8].entries()) {
                const level = royal_level(title_now), towns = new Set<number>();
                for (const seed of some_seeds(36).slice(9 * i, 9 * i + 9)) {
                    agrees(kind, title_now, seed, hero);
                    if (kind === TREATY) {
                        meets(abroad());
                    }
                    const { about } = errand(), here = `${kind} ${hero} ${title_now} ${seed}: ${port_name(town())}`, { first, all } = voyage();
                    nations.add(about);
                    towns.add(town());
                    assert.deepEqual([job.subject, job.target, about === own()], [about, abroad(), false]);
                    assert.ok(town() < PORT_SUPPLY_FIRST && town() !== home() && town() !== abroad() && (port_ptr(town()).flags & HIDDEN) === 0, here);
                    assert.equal(level_of_way(first as u16), level, here);
                    assert.ok(level === 5 || all <= DAYS_THERE[level - 1]! * 25, `${here}: ${all}`);
                    const from = ways(kind === LETTER ? home() : abroad()), other = kind === LETTER ? abroad() : home(), from_other = ways(other);
                    const is_his = (port: number): boolean => (port_ptr(port as PortId).flags & CONTROLLER) === about;
                    const better = from.filter((way, port) => port !== home() && port !== abroad() && (port_ptr(port as PortId).flags & HIDDEN) === 0 && level_of_way(way as u16) === level
                        && (level === 5 || way + from_other[port]! + from[other]! <= DAYS_THERE[level - 1]! * 25) && is_his(port) === (kind === TREATY)).length;
                    if (kind === LETTER || better === 0 || better >= OWN_TOWNS) {
                        assert.equal(is_his(town()) === (kind === TREATY), better > 0, here);
                    }
                }
                assert.ok(towns.size >= 3, `${kind} ${hero} ${title_now}: ${towns.size}`);
            }
            assert.equal(nations.size, 5, "each of the other nations");
        }
    }
});

test("a treaty is read out in a town of the other nation if four of them fit, else in any one", () => {
    const [PORTUGAL, SPAIN, PIETRO] = [0, 1, 4];
    const is_of = (nation: number, port: PortId): boolean => (port_ptr(port).flags & CONTROLLER) === nation;
    /** `not_his`: this town is nobody's. Returns those of the other nation, and how many others. */
    const towns_for = (about: number, title_now: number, not_his?: PortId): { readonly his: readonly PortId[]; readonly others: number } => {
        const all = new Set<PortId>();
        for (const seed of some_seeds(40)) {
            agrees(TREATY, title_now, seed, PIETRO);
            if (not_his !== undefined) {
                port_ptr(not_his).flags = (port_ptr(not_his).flags | CONTROLLER) as u8;
            }
            const drawn = errand();
            job.set({ subject: about as u16, target: capital_of(about) });
            royal.agree({ ...drawn, about: about as NationId });
            meets(abroad());
            all.add(town());
        }
        const his = [...all].filter((port) => is_of(about, port));
        return { his, others: all.size - his.length };
    };
    const few = towns_for(PORTUGAL, 3), enough = towns_for(SPAIN, 1);
    assert.deepEqual([few.his.map(port_name).toSorted(), few.others], [["Rio de Janeiro", "Sofala"], 3]);
    assert.deepEqual([enough.his.length, enough.others], [OWN_TOWNS, 0]);
    const one_less = towns_for(SPAIN, 1, enough.his[0]);
    assert.ok(one_less.others >= 6, `${one_less.others}`);
});

test("which town a treaty gets doesn't hang on which nation it is with", () => {
    const with_spain = new Set<number>();
    for (const seed of some_seeds(120)) {
        before(TREATY, 5, seed);
        for (let port = 0; port < PORT_SUPPLY_FIRST; port++) {
            port_ptr(port as PortId).flags = (port_ptr(port as PortId).flags | CONTROLLER) as u8; // nobody's, so each of the 20 will do
        }
        meets(g.cur_port, [YES]);
        if (errand().about === 1) {
            meets(abroad());
            with_spain.add(town());
        }
    }
    assert.ok(with_spain.size >= 8, `${with_spain.size}`); // with the same random number for both there are 4
});

test("no town of the level: one of a lower or a higher one; a hidden one never; none at all: the script goes on with its own letter, and a treaty needs no town", () => {
    const hide = (hides: (port: number) => boolean): void => {
        for (let port = 0; port < PORT_SUPPLY_FIRST; port++) {
            const { flags } = port_ptr(port as PortId);
            port_ptr(port as PortId).flags = (hides(port) ? flags | HIDDEN : flags & ~HIDDEN) as u8;
        }
    };
    const level_of = (port: number): number => level_of_way(ways_from(g.hero_fleet.home_port)[port]! as u16);
    for (const [open, expected] of [[[1, 5], 1], [[4, 5], 4], [[2, 4], 2]] as const) {
        before(LETTER, 3);
        hide((port) => !(open as readonly number[]).includes(level_of(port)));
        meets(g.cur_port, [YES]);
        assert.equal(level_of(town()), expected);
    }
    const [LONDON_HERO, OTTOMAN] = [2, 2], open = [capital_of(OTTOMAN), port_called("Zeiton")];
    for (const seed of some_seeds(20)) { // Istanbul is as far from London as a letter for a Page, but not one for the Sultan
        before(LETTER, 1, seed, LONDON_HERO);
        hide((port) => !open.includes(port as PortId));
        meets(g.cur_port, [YES]);
        assert.equal(town(), open[errand().about === OTTOMAN ? 1 : 0]);
    }
    before(LETTER);
    hide(() => true);
    assert.doesNotMatch(meets(g.cur_port, [YES]), /An envoy of mine/);
    assert.deepEqual([royal.errand, job.chapter], [undefined, LETTER]);

    agrees(TREATY);
    const other = abroad();
    hide(() => true);
    assert.doesNotMatch(meets(other), /read out/);
    assert.deepEqual([royal.errand, job.is_heard_abroad], [undefined, true]);
    assert.match(meets(home()), /So he accepted my treaty\?/);
    assert.deepEqual([title(), has_mission()], [2, false]);
});

test("every port has a Guild, so each of them can be the town", () => {
    before(LETTER);
    const NO_DOOR = 0xFF, with_door = { guild: 0, palace: 0 };
    for (let port = 0; port < PORT_SUPPLY_FIRST; port++) {
        g.cur_port = port as PortId;
        town_load_entrances();
        for (const building of ["guild", "palace"] as const) {
            const { x, y } = g.building_entrances.e(Building[building] as u16);
            with_door[building] += x !== NO_DOOR && (x !== 0 || y !== 0) ? 1 : 0;
        }
    }
    assert.deepEqual(with_door, { guild: 100, palace: 6 });
});

// ------------------------------------------------------------ from the offer to the title
const REGION = "(?:the )?[A-Z][A-Za-z ]+";
test("a letter: the ruler names the town and the part of the world, its Guild has the letter, then the other ruler, then home", () => {
    for (const is_seen of [true, false]) {
        before(LETTER, 3, 7);
        for (let port = 0; port < PORT_SUPPLY_FIRST; port++) {
            const { flags } = port_ptr(port as PortId);
            port_ptr(port as PortId).flags = (is_seen ? flags | KNOWN : flags & ~KNOWN) as u8;
        }
        const offered = meets(g.cur_port, [YES]), name = port_name(town()), other = port_name(abroad()), { about } = errand();
        const where = is_seen ? "\\. I need" : ", around \\d+.[NS] \\d+.[EW] ?\\. I need";
        assert.match(offered, new RegExp(`I'd like you to do a task for me\\. An envoy of mine has left documents in the Guild of ${name}, in ${REGION}${where} someone to take these documents to .*\\? \\| If you complete this task`));
        assert.deepEqual([errand().is_town_done, job.is_heard_abroad, next_stop(errand())], [false, false, "town"]);
        const before_it = friendship(own(), about);

        // too early at either palace: nothing happens
        assert.equal(meets(abroad()), "You bring me documents? Where are they, then? Come back when you have them!");
        assert.match(meets(home(), [NO]), new RegExp(`^My documents are still in the Guild of ${name}, in ${REGION}! Or do you want to quit\\? \\| $`));
        assert.equal(guild_of(abroad()), "");
        assert.deepEqual([errand().is_town_done, job.is_heard_abroad, friendship(own(), about), title()], [false, false, before_it, 3]);

        assert.match(guild_of(town()), new RegExp(`Old Guild Worker.* The documents from the envoy\\? Here they are\\. They are for the palace of ${other}\\.$`));
        assert.equal(next_stop(errand()), "abroad");
        assert.equal(guild_of(town()), "", "only once");
        assert.match(meets(home(), [NO]), /those documents to/);

        g.set_snr_shared_flags(0, 1 as u8);
        assert.match(meets(abroad()), /^Documents from King Manuel\? Ah, thank you\. Please give Manuel my best regards\.$/);
        assert.equal(g.snr_shared_flags(0), 3, "the script's other flags stay");
        assert.deepEqual([next_stop(errand()), friendship(own(), about)], ["home", before_it.map((points) => Math.min(100, points + 5))]);
        assert.match(meets(abroad()), /^Hurry back and give King Manuel my best\.$/);
        assert.deepEqual(friendship(own(), about), before_it.map((points) => Math.min(100, points + 5)));
        assert.match(meets(home()), /Good work\. I knew I could trust you\..* you shall be known as/);
        assert.deepEqual([title(), has_mission(), royal.errand, fame()], [4, false, undefined, [...FAME]]);
    }
});

test("a treaty: the other ruler agrees and names the town, its Guild reads it out, then home", () => {
    for (const is_seen of [true, false]) {
        before(TREATY, 3, 9);
        for (let port = 0; port < PORT_SUPPLY_FIRST; port++) {
            const { flags } = port_ptr(port as PortId);
            port_ptr(port as PortId).flags = (is_seen ? flags | KNOWN : flags & ~KNOWN) as u8;
        }
        assert.match(meets(g.cur_port, [YES]), /I would like to make a treaty with .*\. .* Once he has signed it, a Guild far away must read it out\. He will tell you which one\. Will you do it\? \| If you complete this task/);
        const { about } = errand(), before_it = friendship(own(), about);
        assert.deepEqual([errand().town, next_stop(errand())], [undefined, "abroad"]);
        assert.match(meets(home(), [NO]), /Please hurry to .* do you dare refuse an order from me\?/);

        const signed = meets(abroad()), name = port_name(town()), where = `But first have it read out in the Guild of ${name}, in ${REGION}${is_seen ? "!" : ", around \\d+.[NS] \\d+.[EW] ?\\."}$`;
        assert.match(signed, new RegExp(`^So King Manual is proposing a treaty\\.\\.\\. Alright then\\. Go tell him I am in favor\\. ${where}`));
        const closer = before_it.map((points) => Math.min(100, points + 10));
        assert.deepEqual([next_stop(errand()), job.is_heard_abroad, friendship(own(), about)], ["town", true, closer]);

        assert.match(meets(abroad()), new RegExp(`^${where}`));
        assert.match(meets(home(), [NO]), new RegExp(`^He has signed\\? But the Guild of ${name}, in ${REGION}, still has to read it out! Or do you want to quit\\? \\| $`));
        assert.deepEqual([title(), has_mission(), friendship(own(), about)], [3, true, closer]);
        assert.equal(guild_of(abroad()), "");

        assert.match(guild_of(town()), new RegExp(`Listen, everybody! A treaty between Portugal and ${text_at(g.nation_names(about))}! Now you can tell your ruler\\.$`));
        assert.equal(guild_of(town()), "");
        assert.match(meets(abroad()), /^Please go\. And give my best to King Manuel\.$/);
        assert.match(meets(home()), /So he accepted my treaty\?.* you shall be known as/);
        assert.deepEqual([title(), has_mission(), royal.errand], [4, false, undefined]);
    }
});

test("NO: the first one in a year is free, the next one costs half; another ruler when he asks again", () => {
    for (const kind of [LETTER, TREATY] as const) {
        before(kind, 3, 5);
        const first = meets(g.cur_port, [NO]);
        assert.match(first, /You refuse\? Very well, I will overlook it this once/);
        assert.deepEqual([fame(), has_mission(), royal.errand], [[...FAME], false, undefined]);
        g.snr_shared.section = kind;
        g.snr_shared.subsection = OFFER as u8;
        const again = meets(g.cur_port, [NO, YES]);
        assert.notEqual(again.slice(0, again.indexOf("|")), first.slice(0, first.indexOf("|")));
        assert.match(again, /if you refuse, you will lose half of your fame.*You refuse to do my bidding\?!/);
        assert.deepEqual([fame(), has_mission()], [HALF, false]);
    }
});

test("giving up at home costs half of the trade and piracy fame at each stop, after a warning", () => {
    for (const kind of [LETTER, TREATY] as const) {
        for (const stop of [0, 1]) {
            agrees(kind, 3, 5);
            if (stop === 1) {
                if (kind === LETTER) {
                    guild_of(town());
                } else {
                    meets(abroad());
                }
            }
            assert.match(meets(home(), [YES, NO]), /if you give up, you will lose half of your fame/);
            assert.deepEqual([fame(), has_mission()], [[...FAME], true]);
            assert.match(meets(home(), [YES, YES]), /I no longer wish to see your face/);
            assert.deepEqual([fame(), has_mission(), royal.errand, title()], [HALF, false, undefined, 3]);
        }
    }
});

test("two nations can't become closer than best friends", () => {
    for (const kind of [LETTER, TREATY] as const) {
        agrees(kind);
        const { about } = errand();
        nation_ptr(about).set_friendship(own(), 97 as u8);
        nation_ptr(own()).set_friendship(about, 40 as u8);
        if (kind === LETTER) {
            guild_of(town());
        }
        meets(abroad());
        assert.deepEqual(friendship(about, own()), [100, kind === LETTER ? 45 : 50]);
    }
});

// ------------------------------------------------------------ with the original's missions, and the option switched
test("a letter of the original goes on as it was with the option on, and one of the port's own with the option off", () => {
    for (const kind of [LETTER, TREATY] as const) {
        before(kind);
        setOption("royal_missions", false);
        assert.doesNotMatch(meets(g.cur_port, [YES]), /An envoy of mine|read it out/);
        setOption("royal_missions", true);
        assert.equal(royal.errand, undefined);
        const other = capital_of(job.subject);
        assert.match(meets(other), kind === LETTER ? /^Documents from King Manuel\? Ah, thank you\. Please give Manuel my best regards\.$/ : /^So King Manual is proposing a treaty\.\.\. Alright then\. Go tell him I am in favor\.$/);
        meets(home());
        assert.deepEqual([title(), has_mission()], [2, false]);

        agrees(kind);
        setOption("royal_missions", false);
        const at_first = meets(abroad());
        assert.match(at_first, kind === LETTER ? /^You bring me documents\?/ : /But first have it read out/);
        guild_of(town());
        meets(abroad());
        assert.equal(next_stop(errand()), "home");
        meets(home());
        assert.deepEqual([title(), has_mission()], [2, false]);
    }
});

test("the terms count only for the mission to which they belong", () => {
    for (const [kind, has_done_town, is_heard, is_named, counts] of [
        [LETTER, false, false, true, true], [LETTER, false, true, true, false], [LETTER, true, true, true, true],
        [TREATY, false, false, false, true], [TREATY, false, true, true, true], [TREATY, false, true, false, false], [TREATY, false, false, true, false], [TREATY, true, true, true, true],
    ] as const) {
        agrees(kind);
        const { about } = errand();
        royal.agree({ kind, about, town: is_named ? 5 : undefined, is_town_done: has_done_town });
        job.is_heard_abroad = is_heard;
        assert.equal(royal.errand !== undefined, counts, `${kind} ${has_done_town} ${is_heard} ${is_named}`);
        job.set({ subject: (about + 1) as u16 });
        assert.equal(royal.errand, undefined);
    }
});

// ------------------------------------------------------------ the waitress and the journal
const NEXT = ["Ordered to (?:take|act)", "Ordered to deliver a letter to|has signed the treaty", "Our ruler is waiting for us"] as const;
test("the waitress and the journal know the next stop; the journal reads as in the original with the option off", () => {
    const asks = (port: PortId): string => {
        g.cur_port = port;
        return scene([], waitress_job_info).last_words;
    };
    for (const kind of [LETTER, TREATY] as const) {
        game(ON, function* (h) {
            yield* is_asked(h, 3, true, kind);
            const { about } = errand(), other = abroad(), name = port_name(other), nation = text_at(g.nation_names(about));
            const to_ruler = new RegExp(`^If you are looking for (?:the palace of|the office of the Governor-General of) ${nation}, try ${name}\\.\\.\\. I believe it's around \\d+`);
            const to_town = (): RegExp => new RegExp(`^${kind === LETTER ? "The documents for the palace\\? The Guild in" : "The treaty\\? The Guild in"} ${port_name(town())} (?:has them|has to read it out)\\. I believe it's around \\d+.[NS] \\d+.[EW]`);
            const says = [journal()];
            const does_town = (): void => {
                assert.match(asks(home()), to_town());
                assert.equal(asks(town()), "Why don't you ask at the guild.");
                guild_of(town());
            };
            if (kind === LETTER) {
                does_town();
                says.push(journal());
                assert.match(asks(home()), to_ruler);
                assert.equal(asks(other), "So you came here for business.");
                meets(other);
            } else {
                assert.match(asks(home()), to_ruler);
                meets(other);
                says.push(journal());
                does_town();
            }
            says.push(journal());
            assert.equal(asks(other), "You have done everything. Now your ruler is waiting for you!");
            for (const [i, said] of says.entries()) {
                assert.match(said, new RegExp(`(?:${NEXT[i]})[^.]*\\.?[^.]*\\.\\s*$`), said);
            }
            const all = says.at(-1)!, visited = port_name(town());
            for (const text of kind === LETTER
                ? [`Ordered to take documents from the Guild of ${visited} to ${name}.`, "Ordered to deliver a letter to", `Delivered the documents in ${name}. Our ruler is waiting for us.`]
                : [`Ordered to act as an envoy and conclude a treaty with ${nation}.`, `${nation} has signed the treaty. The Guild of ${visited} has to read it out.`, `The treaty was read out in ${visited}. Our ruler is waiting for us.`]) {
                assert.ok(all.replace(/\s+/g, " ").includes(text), `${text}: ${all}`);
            }
            const entries = journal_entries().slice(-3);
            assert.deepEqual(entries.map((entry) => entry.slice(0, 3)), Array.from({ length: 3 }, () => [entries[0]![0], kind + 18, about]));
            setOption("royal_missions", false);
            const plain = journal().replace(/\s+/g, " ");
            assert.equal(plain.split(kind === LETTER ? "Ordered to deliver a letter to" : "Ordered to act as an envoy").length - 1, 3);
            assert.doesNotMatch(plain, /Guild of|waiting for us/);
        });
    }
});

// ------------------------------------------------------------ through the doors of the towns
/** To this port at noon. */
function* goes_to(h: Hands, port: PortId): Script {
    yield* h.leave();
    move_to(port);
    g.time_tick = NOON as u8;
}
/** Meet Ruler in the Palace there, and out again. Returns what was said. */
function* audience(h: Hands, port: PortId): Script<string> {
    yield* goes_to(h, port);
    assert.ok(yield* h.enter(Building.palace));
    const hears = listen();
    yield* meet_ruler(h, false);
    return hears();
}
const NO_JOBS = /You owe the bank too much money/;
test("with the doors, on foot: the Guild hands out the letter or reads the treaty out also to whoever owes the bank too much, and then has no job for him; the palaces only let him in when he has paid", () => {
    for (const kind of [LETTER, TREATY] as const) {
        const options: readonly OptionId[] = [...ON, "too_much_debt"];
        game(options, function* (h) {
            yield* is_asked(h, 1, true, kind);
            const { about } = errand(), other = abroad();
            const third = NATIONS.find((nation) => nation !== about && nation !== own())!;
            for (const nation of NATIONS) {
                fame_ptr(g.hero_id).set_nation_fame(nation, 120 as u8);
            }
            const state = royal.save();
            assert.doesNotMatch(yield* audience(h, capital_of(third)), /documents|treaty/i, "a third ruler hasn't heard of anything");
            assert.deepEqual([royal.save(), job.is_heard_abroad], [state, false]);
            const sees_other = function* (): Script {
                set_bank_balance(-100_000 as s32);
                yield* goes_to(h, other);
                const hears = listen();
                assert.equal(yield* h.enter(Building.palace), false);
                assert.match(hears(), NO_JOBS);
                assert.equal(job.is_heard_abroad, false);
                set_bank_balance(0 as s32);
                assert.match(yield* audience(h, other), kind === LETTER ? /Documents from/ : /treaty|treat with me/);
                assert.equal(job.is_heard_abroad, true);
            };
            const goes_to_town = function* (): Script {
                set_bank_balance(-100_000 as s32);
                yield* goes_to(h, town());
                let hears = listen();
                assert.ok(yield* h.enter(Building.guild), "he can go in afterwards");
                assert.match(hears(), kind === LETTER ? /The documents from the envoy\?/ : /Listen, everybody!/);
                assert.equal(errand().is_town_done, true);
                yield* h.leave();
                g.time_tick = NOON as u8;
                hears = listen();
                assert.ok(yield* h.enter(Building.guild));
                assert.doesNotMatch(hears(), /The documents|Listen, everybody!/);
                yield* h.back_to(MenuOf.guild);
            };
            for (const step of kind === LETTER ? [goes_to_town, sees_other] : [sees_other, goes_to_town]) {
                yield* step();
            }
            set_bank_balance(0 as s32);
            assert.match(yield* audience(h, home()), /you shall be known as/);
            assert.deepEqual([title(), has_mission()], [2, false]);
        });
    }
});

// ------------------------------------------------------------ saved games
test("a saved game keeps the errand at each stop; the slot alone, as the DOS game leaves it, is one of the original: the letter goes straight to the other ruler, a treaty that he has signed straight home", () => {
    for (const kind of [LETTER, TREATY] as const) {
        for (const stops of [0, 1, 2]) {
            let state: ReturnType<typeof royal.save> | undefined, other: PortId = 0, is_heard = false;
            const file = game(ON, function* (h) {
                yield* is_asked(h, 3, true, kind);
                yield* h.leave();
                other = abroad();
                for (let i = 0; i < stops; i++) {
                    if (next_stop(errand()) === "town") {
                        yield* goes_to(h, town());
                        assert.ok(yield* h.enter(Building.guild));
                    } else {
                        yield* audience(h, other);
                    }
                }
                state = royal.save();
                is_heard = job.is_heard_abroad;
                yield* goes_to(h, home());
                yield* save(h, 2);
            });
            for (const options of [ON, OFF]) {
                game(options, function* () {
                    assert.deepEqual([royal.save(), royal.errand, job.is_heard_abroad], [state, state!.mission, is_heard]);
                }, { file, slot: 2 });
            }
            game(ON, function* (h) {
                assert.deepEqual([royal.errand, job.target, job.is_heard_abroad], [undefined, other, is_heard]);
                if (!is_heard) {
                    assert.match(yield* audience(h, other), kind === LETTER ? /Documents from/ : /treaty|treat with me/);
                }
                at_home(3);
                assert.match(yield* audience(h, home()), /you shall be known as/);
                assert.equal(title(), 4);
            }, { file: file.slice(0, FILE), slot: 2 });
        }
    }
});

test("an errand that doesn't look right is left out", () => {
    const file = game(ON, function* (h) {
        yield* is_asked(h, 3, true, LETTER);
        yield* h.leave();
        yield* save(h, 2);
    });
    const slots = file.subarray(0, FILE), extras = readExtras(file.subarray(FILE))!;
    const blocks: readonly (readonly [mission: { readonly kind: number; readonly about: number; readonly town?: number; readonly is_town_done: unknown }, is_right: boolean])[] = [
        [{ kind: 7, about: 3, town: 40, is_town_done: false }, true], [{ kind: 7, about: 3, town: 40, is_town_done: true }, true], [{ kind: 7, about: 6, town: 40, is_town_done: false }, false],
        [{ kind: 7, about: 3, town: 100, is_town_done: false }, false], [{ kind: 7, about: 3, is_town_done: false }, false], [{ kind: 9, about: 3, town: 40, is_town_done: false }, false],
        [{ kind: 8, about: 3, is_town_done: false }, true], [{ kind: 8, about: 3, is_town_done: true }, false], [{ kind: 8, about: 3, town: 40, is_town_done: true }, true], [{ kind: 8, about: 3, town: 99, is_town_done: 1 }, true],
    ];
    for (const [mission, is_right] of blocks) {
        game(ON, function* () {
            const read = royal.save().mission as Errand | null;
            assert.equal(read !== null, is_right, JSON.stringify(mission));
            assert.ok(!read || (read.kind === mission.kind && read.town === mission.town && read.is_town_done === (mission.is_town_done === true)));
        }, { file: Uint8Array.from([...slots, ...writeExtras({ 3: { ...extras[3]!, royal_missions: { v: 1, mission } } })]), slot: 2 });
    }
});
