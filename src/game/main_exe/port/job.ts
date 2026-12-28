// The job from the Guild or the mission of a king that the hero has taken on. The story script that all heroes share keeps it in its variables
// (JohanLi's common-quests-and-royal-missions.md); the Pub, the Guild and the palace look at them.
import { g } from "../../gen/globals.ts";
import { mul16, s16, u16, u8 } from "../../x86/int.ts";

/** Kinds of jobs; from `royal_trade` on they are missions. */
export const Job = {
    none: 0, transport: 1, buy_goods: 2, letter: 3, pirates: 4, debt: 5,
    royal_trade: 6, royal_letter: 7, treaty: 8, allied_ports: 9, discoveries: 10, treasure: 11, fleet: 12,
} as const;

/** From this kind on it's a mission for the ruler of the hero's nation. */
export const FIRST_MISSION = Job.royal_trade;
/** The parts of a mission in the script: the ruler offers it; the hero comes back. Each has one question: whether he takes it, and whether he gives it up. */
export const MissionPart = { offer: 1, goes_on: 2 } as const;

/** Where the stories begin in Meet Ruler, in place of a building (see snr_match_shared_route). */
export const BEFORE_THE_RULER = 0x15;

/** How far it has come with the next mission: he has enough fame for one; he has heard that the ruler is looking for him; the ruler has offered him one. */
export const Mission = { waits: 1, invited: 2, offered: 4 } as const;

/** Story variables. */
export const Var = {
    offers: 0, offer_seeds: 3, kind: 6, seed: 8, discovery: 9, unloaded: 11, days_left: 12, ports_asked: 14, port: 16, target: 17, subject: 18, amount: 19, months: 20, payment: 21, fame: 22, overseas: 23, deadline: 24,
    advance: 27, next_mission: 30, addressee: 32, sender: 33, family_name: 34, goods_name: 35, ruler_face: 50,
} as const;
const MISSION_FLAGS = 2; // story flags 16 to 23
const PIRATE_FLAGS = 0, BEATEN_LATE = 0x04, FIGHTS_PIRATE = 0x08; // story flags 0 to 7: 2 and 3
const FLEET_BEATEN = 0x04; // the same for a mission: 2
const HEARD_ABROAD = 0x02; // the same: 1

export const job = {
    /** Number of the chapter in the story script; 0 = he has no job. Usually the same as `kind`. */
    get chapter(): u8 {
        return g.snr_shared.section;
    },
    /** See Job. */
    get kind(): u16 {
        return g.snr_shared_vars(Var.kind);
    },
    /** The port of those who gave him the job. Or the one where somebody knows more about the treasure; ID_NONE: not known yet. */
    get port(): u16 {
        return g.snr_shared_vars(Var.port);
    },
    set port(v: u16) {
        g.set_snr_shared_vars(Var.port, v);
    },
    /** Where he has to go: a port. Or whom he has to find: the debtor, the person who knows where the treasure is. ID_NONE: not known yet. */
    get target(): s16 {
        return s16(g.snr_shared_vars(Var.target));
    },
    set target(v: s16) {
        g.set_snr_shared_vars(Var.target, u16(v));
    },
    /** What it's about: goods, the treasure (an item), the nation of the other king or of the fleets to beat, NATION_NONE for pirates. For a debt anything, and 0 after it was paid. */
    get subject(): u16 {
        return g.snr_shared_vars(Var.subject);
    },
    set subject(v: u16) {
        g.set_snr_shared_vars(Var.subject, v);
    },
    /** See Mission; several bits. */
    get mission(): u8 {
        return g.snr_shared_flags(MISSION_FLAGS);
    },
    set mission(v: u8) {
        g.set_snr_shared_flags(MISSION_FLAGS, v);
    },
    /** Collect Debt: the Bank hasn't said yet who the debtor is. Until then `target` and `debt` are left from an earlier job. */
    get is_debtor_unknown(): boolean {
        return g.snr_shared.section === Job.debt && g.snr_shared.subsection === 0;
    },
    /** How much gold the debtor owes, in units of 50,000. */
    get debt(): s16 {
        return s16(g.snr_shared_vars(Var.amount));
    },
    /** How many lots of goods he has to bring, or how many pirates he has to beat. The same variable as `debt`. */
    get amount(): s16 {
        return s16(g.snr_shared_vars(Var.amount));
    },
    /**
     * For the mission of allied ports: how many more the ruler has asked for when he offered it (`amount` is how many the nation must have then). Only right after that: the script uses
     * this variable for other things, too.
     */
    get ports_asked(): s16 {
        return s16(g.snr_shared_vars(Var.ports_asked));
    },
    /** For Defeat Pirates: the last of them was beaten after the deadline. */
    get is_beaten_late(): boolean {
        return (g.snr_shared_flags(PIRATE_FLAGS) & BEATEN_LATE) !== 0;
    },
    /** The same; and no battle against one of them is going on. */
    set is_beaten_late(v: boolean) {
        const others = g.snr_shared_flags(PIRATE_FLAGS) & ~(BEATEN_LATE | FIGHTS_PIRATE);
        g.set_snr_shared_flags(PIRATE_FLAGS, u8(v ? others | BEATEN_LATE : others));
    },
    /** For the ruler's fleet: it is beaten. */
    get is_fleet_beaten(): boolean {
        return (g.snr_shared_flags(PIRATE_FLAGS) & FLEET_BEATEN) !== 0;
    },
    set is_fleet_beaten(v: boolean) {
        const others = g.snr_shared_flags(PIRATE_FLAGS) & ~FLEET_BEATEN;
        g.set_snr_shared_flags(PIRATE_FLAGS, u8(v ? others | FLEET_BEATEN : others));
    },
    /** For the ruler's letter: the other ruler has it. For the treaty: he has agreed. */
    get is_heard_abroad(): boolean {
        return (g.snr_shared_flags(0) & HEARD_ABROAD) !== 0;
    },
    set is_heard_abroad(v: boolean) {
        const others = g.snr_shared_flags(0) & ~HEARD_ABROAD;
        g.set_snr_shared_flags(0, u8(v ? others | HEARD_ABROAD : others));
    },
    /** How many months he has for it. */
    get months(): s16 {
        return s16(g.snr_shared_vars(Var.months));
    },
    /** Days until then; the script works them out before it says so. */
    get days_left(): s16 {
        return s16(g.snr_shared_vars(Var.days_left));
    },
    /** The discovery that he is telling the ruler about. */
    get discovery(): s16 {
        return s16(g.snr_shared_vars(Var.discovery));
    },
    /** Portrait of the ruler who has given him the mission. */
    get ruler_face(): u16 {
        return g.snr_shared_vars(Var.ruler_face);
    },
    /** For a treasure hunt: how often the informant is overseas. 0 never, 1 every second time, 2 two times out of three. */
    get overseas(): u16 {
        return g.snr_shared_vars(Var.overseas);
    },
    /** The chapter for the mission for which the ruler is looking for him. */
    get next_mission(): u16 {
        return g.snr_shared_vars(Var.next_mission);
    },
    /** The three jobs that the Guild has today, 0 (transport) to 4 (a debt): one less than in Job. */
    offer: (i: number): u16 => g.snr_shared_vars(u16(Var.offers + i)),
    /** The random numbers of offer `i` begin with this one. */
    offer_seed: (i: number): u16 => g.snr_shared_vars(u16(Var.offer_seeds + i)),
    /** The hero asks about offer `i`. Its random numbers begin with its own, so it's the same job each time he asks. */
    choose_offer(i: number): void {
        g.set_snr_shared_vars(Var.seed, job.offer_seed(i));
    },
    /** How much trade fame he gets for it. */
    get fame(): u16 {
        return g.snr_shared_vars(Var.fame);
    },
    /** The gold that he got when he agreed. */
    get advance(): u16 {
        return g.snr_shared_vars(Var.advance);
    },
    /** The last day for it, as the script counts days: see day_in_months. */
    get deadline(): u16 {
        return g.snr_shared_vars(Var.deadline);
    },
    /** What the script would write into its variables for such a job, for those of the port's own (job_talks.ts). `addressee`, `sender`, `family_name`, `goods_name`: addresses of names, for its texts. */
    set(values: Partial<Readonly<Record<keyof typeof Var, u16>>>): void {
        for (const [name, value] of Object.entries(values)) {
            g.set_snr_shared_vars(Var[name as keyof typeof Var], value);
        }
    },
};

/** The day so many months from now, as the script counts them: 30 for each month. */
export function day_in_months(months: u16): u16 {
    const { year, month, day } = g.date;
    return u16(mul16(u16(mul16(year, 12) + month + months), 30) + day);
}
