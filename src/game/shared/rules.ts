// The numbers of the port's own rules that the player can read in the settings ("Details", shell/details.ts) as well: without the game's memory, so that the page can take them from the same place as the
// game. Decomp repo: docs/port/earned_ships.md, guild_goods.md.
import type { s32, u16, u32, u8 } from "../x86/int.ts";

/** What leads the hero to a step: one of them is enough. */
export interface Step {
    /** Fame of the kind that counts. */
    readonly fame: u16;
    /** Noble title, from 1 (Page) to 9 (Duke); only for the jobs of the Guild. For ships each has its own, see SHIPS. */
    readonly title: u8;
    /** The hero's own Navigation or Battle Level; only for ships. */
    readonly level: u8;
}
/** Step 1 to 5, for the ships of option `earned_ships` and the levels of the jobs of option `guild_jobs`: every second one of the game's own limits for a title (g.title_fame_thresholds, 500 x n x n). */
export const STEPS: readonly Step[] = [
    { fame: 0, title: 0, level: 0 },
    { fame: 500, title: 1, level: 9 },
    { fame: 4500, title: 3, level: 13 },
    { fame: 12_500, title: 5, level: 17 },
    { fame: 24_500, title: 7, level: 21 },
];

// ------------------------------------------------------------ option `guild_jobs`
/** For each of these points of Economy a port offers jobs of one more level. */
export const ECONOMY_A_LEVEL = 200;
/** One offer in so many is of the next level up, and one in so many of a lower one. */
export const ONE_OFFER_IN = 10;
/** So many days, one way, the jobs of levels 1 to 4 go. */
export const DAYS_THERE: readonly u16[] = [8, 15, 24, 35];
/** So many goods to buy or to take somewhere bring the full trade fame, by the level of the job: from level 2 on, about half of what an average ship of that step on the trade track carries. The ruler (option
 * `royal_missions`) asks for at least as many. */
export const FULL_FAME_FROM: readonly u16[] = [0, 200, 250, 350, 500];

// ------------------------------------------------------------ option `dearer_ports`
/** So many times as much gold the hero has to invest for the same support as in the original. 1: as much. */
export const SUPPORT_COSTS: u16 = 2;

// ------------------------------------------------------------ option `mate_jobs`
/** The chief navigator's Navigation Level counts on the hero's own ship, but at most so many levels above the hero's. */
export const LEVELS_ABOVE: u8 = 5;
/** Somebody with Negotiation gets a ship for so many percent of its price less. */
export const NEGOTIATION_PERCENT: u8 = 5;

// ------------------------------------------------------------ option `royal_missions`
/** Decomp repo: docs/port/royal_missions.md. A hero with a title gets so many percent of the ruler's missions of each of these two kinds, whatever his fame is. */
export const LETTER_PERCENT: u16 = 10, TREATY_PERCENT: u16 = 10;
/** One in so many of the others goes by another fame than the greatest, if the hero has at least so big a part of what the title needs of it. */
export const OTHER_FAME_IN: u16 = 5, OTHER_FAME_PART: u16 = 4;
/** So many ports the nation has to win, by the hero's title: up to Squire, up to Baron, and higher. */
export const PORTS_WANTED: readonly u16[] = [2, 3, 5];
/** Discoveries that are worth so many points, by the title in the same way; the script knows a third number, but from CERTAIN_FROM on the ruler wants one certain discovery. */
export const POINTS_WANTED: readonly u16[] = [50, 100], CERTAIN_FROM: u8 = 4;
/** Goods for so many percent of the room that the fleet has beside water and food for so many days; one time in so many for one more ship. At least FULL_FAME_FROM. */
export const ROYAL_ROOM = { least: 80, most: 100, days_of_food: 10, ship_more_in: 5 } as const;
/** But they never cost more than this, by the level of the mission, from 2 on. */
export const ROYAL_COST: readonly s32[] = [50_000, 100_000, 200_000, 300_000];
/** So many percent of what the goods cost the ruler pays. */
export const ROYAL_PAYS: u16 = 50;
/** A letter or a treaty: the whole voyage, home, to a Guild far away, to the other ruler, takes at most so many halves of the days one way of its level (DAYS_THERE); on the highest level it has no limit. */
export const ERRAND_HALVES: u16 = 5;
/** The other ruler has his treaty read out in one of his own towns only if so many of them are as far away as they should be; else in any town. */
export const OWN_TOWNS: u16 = 4;
/** A fleet to beat, by the hero's piracy fame: from this strength on its captain is one for the levels 2 to 5 (fleet_strength in port/royal_fleet.ts). Merchants reach some 200, fleets of war 340 to 1,300. */
export const CAPTAIN_STRENGTH: readonly u16[] = [110, 250, 600, 970];
/** So many percent of the captains, by the same levels from 1 on, are far away on purpose: farther than the jobs two levels lower go (DAYS_THERE), but no farther than those of the level itself. He is
 * one of at least so many, if there are so many: beside those of the first nation also those of the next ones. */
export const FAR_PERCENT: readonly u16[] = [0, 0, 20, 40, 60], FAR_CHOICE = 3;
/** A treasure brings so much adventure fame, about as much as two discoveries. Each of the two towns to which the hero is sent for it is at most so many days out of his way. */
export const TREASURE_FAME: u16 = 1000, TREASURE_DETOUR: u16 = 8;
/** From this title on a ruler gives his Tax Free Permit for nothing, as in the original. */
export const PERMIT_FREE_FROM: u8 = 6;

/** The third of the titles in which this one is: 0, 1 or 2, as the script counts them. */
export const third_of_titles = (title: number): number => (title < 3 ? 0 : title < 6 ? 1 : 2);
/** The level, 1 to 5 as that of the jobs, of the mission for the next title of a hero with this one. */
export const royal_level = (title: number): number => (title < 2 ? 2 : title < 4 ? 3 : title < 6 ? 4 : 5);

// ------------------------------------------------------------ option `earned_ships`
/** The titles by their number, as the game writes them (`g.title_names`). 0: none. */
export const TITLES: readonly string[] = ["", "Page", "Squire", "Knight", "Baronet", "Baron", "Viscount", "Earl", "Marquis", "Duke"];
/** The ways to bigger ships: trade by trade fame, war by piracy fame and the Battle Level, adventure by adventure fame; the Navigation Level counts on trade and adventure. */
export const TRACKS = ["trade", "war", "adventure"] as const;
export type Track = (typeof TRACKS)[number];
/** Whoever has put so much gold into a Shipyard is its patron and one step higher there: the gold that opens step 2, 3, 4 and 5. About the price of one more good ship of that step. */
export const PATRON_GOLD: readonly u32[] = [20_000, 50_000, 150_000, 300_000];

/** From which step on a Shipyard sells a type of ship, on each track. Undefined: never on this one. */
export interface ShipSteps extends Readonly<Record<Track, u8 | undefined>> {
    readonly name: string;
    /** The title that opens it as well, whatever the hero's steps are. 0: everybody can buy it. */
    readonly title: u8;
}
/** By the number of the type. */
export const SHIPS: readonly ShipSteps[] = [
    { name: "Balsa", trade: 1, war: 1, adventure: 1, title: 0 },
    { name: "Hansa Cog", trade: 1, war: 1, adventure: 1, title: 0 },
    { name: "Dhow", trade: 1, war: 1, adventure: 1, title: 0 },
    { name: "Buss", trade: 2, war: 2, adventure: undefined, title: 1 },
    { name: "Tallette", trade: 1, war: 1, adventure: 1, title: 0 },
    { name: "Caravela Latina", trade: 1, war: 1, adventure: 1, title: 0 },
    { name: "Caravela Redonda", trade: 1, war: 1, adventure: 1, title: 0 },
    { name: "Brigantine", trade: 1, war: 1, adventure: 1, title: 0 },
    { name: "Nao", trade: 2, war: 3, adventure: 3, title: 3 },
    { name: "Carrack", trade: 3, war: 3, adventure: 4, title: 4 },
    { name: "Galleon", trade: 4, war: 4, adventure: 5, title: 5 },
    { name: "Xebec", trade: 3, war: 3, adventure: 4, title: 3 },
    { name: "Pinnace", trade: 1, war: 1, adventure: 1, title: 0 },
    { name: "Sloop", trade: 2, war: 2, adventure: 2, title: 2 },
    { name: "Frigate", trade: 5, war: 4, adventure: 4, title: 7 },
    { name: "Barge", trade: 5, war: 5, adventure: undefined, title: 8 },
    { name: "Full-rigged Ship", trade: 5, war: 5, adventure: undefined, title: 9 },
    { name: "Junk", trade: 2, war: 2, adventure: 2, title: 1 },
    { name: "Light Galley", trade: 1, war: 1, adventure: 1, title: 0 },
    { name: "Flemish Galleon", trade: 3, war: 3, adventure: 4, title: 4 },
    { name: "Venetian Galeass", trade: 4, war: 4, adventure: 5, title: 6 },
    { name: "La Reale", trade: 4, war: 3, adventure: 3, title: 4 },
    { name: "Tekkousen", trade: 5, war: 5, adventure: 5, title: 8 },
    { name: "Atakabune", trade: 3, war: 2, adventure: 3, title: 2 },
    { name: "Kansen", trade: 1, war: 1, adventure: 1, title: 0 },
];

// ------------------------------------------------------------ option `ruler_ships`
/** The ships that the ruler has for two titles, by the track of the hero's greatest fame: the numbers of their types. */
export interface RulerShips extends Readonly<Record<Track, u8>> {
    /** The titles, one ship for each: the first has a hull of the first of RULER_HULLS, the other the second. */
    readonly titles: readonly [u8, u8];
    /** How good these ships are, 2 to 5. Not always the step in SHIPS: for an explorer the Venetian Galeass has 5 there, the Frigate 4. */
    readonly tier: u8;
}
export const RULER_SHIPS: readonly RulerShips[] = [
    { titles: [2, 3], tier: 2, trade: 8, war: 13, adventure: 13 }, // Nao, Sloop, Sloop
    { titles: [4, 5], tier: 3, trade: 9, war: 19, adventure: 21 }, // Carrack, Flemish Galleon, La Reale
    { titles: [6, 7], tier: 4, trade: 10, war: 20, adventure: 20 }, // Galleon, Venetian Galeass, Venetian Galeass
    { titles: [8, 9], tier: 5, trade: 15, war: 16, adventure: 14 }, // Barge, Full-rigged Ship, Frigate
];
/** The woods of their hulls, as the Shipyard counts them: Beech, which leaves the durability as it is, and Copper, which gives a fifth more. */
export const RULER_HULLS: readonly [u8, u8] = [2, 4];
/** The ruler gives nothing worse than the worst ship of the fleet, but that brings nobody a ship above this tier before his title does. */
export const RULER_RAISES_TO: u8 = 4;

// ------------------------------------------------------------ option `flee_head_start`
/** So many steps of the time at sea nobody attacks a hero who has got away: a day. */
export const HEAD_START: u8 = 72;

// ------------------------------------------------------------ option `navigator_routes`
/** How well a navigator finds the way of Auto Sail. Decomp repo: docs/port/auto_sail.md. */
export interface PilotLevel {
    /** From so many points on: (Seamanship + Knowledge) / 2 + Navigation Level, of which at most PILOT_LEVELS_COUNT count. */
    readonly points: u8;
    /** So many tiles he sails at most from one port that the hero knows to the next; undefined: he needs no ports. */
    readonly farthest?: u16;
    /** He misjudges how far it is by up to so many percent, */
    readonly misjudges: u8;
    /** and names up to so many percent too few days. */
    readonly hopeful: u8;
}
/** Level 1 to 5. */
export const PILOT_LEVELS: readonly PilotLevel[] = [
    { points: 0, farthest: 120, misjudges: 60, hopeful: 40 },
    { points: 65, farthest: 160, misjudges: 40, hopeful: 30 },
    { points: 80, farthest: 210, misjudges: 25, hopeful: 20 },
    { points: 95, farthest: 240, misjudges: 10, hopeful: 10 },
    { points: 97, misjudges: 0, hopeful: 0 },
];
/** Somebody with a high Navigation Level but middling abilities doesn't get far with that alone. */
export const PILOT_LEVELS_COUNT: u8 = 10;
/** From this level on he also follows coasts without ports, and from this one on he knows the winds and currents. */
export const FOLLOWS_COASTS: u8 = 2, KNOWS_WINDS: u8 = 4;

// ------------------------------------------------------------ option `livelier_seas`
/** The captains of merchants know their routes: so many points more than the others, see PilotLevel. Decomp repo: docs/port/livelier_seas.md. */
export const MERCHANTS_KNOW_MORE: u8 = 20;

/** So many times as fast the fleets of the six nations are done in a port: 3 to 5 days there in place of 8 to 15. */
export const PORT_DAYS_PART: u8 = 3;
/** So many ports merchants call at who cross the ocean, and from this average step of their ships on the trade track (SHIPS) on they do. The others stay in Europe. */
export const OCEAN_CALLS: u8 = 3, OCEAN_STEP: u8 = 2;
/** Part of the world to which some merchants always sail. */
export interface OceanTrade {
    readonly name: string;
    /** The first and the last port of each group of its ports. */
    readonly ports: readonly (readonly [first: u8, last: u8])[];
    /** So many fleets of each nation. If one has fewer that can cross the ocean, others take their places. */
    readonly fleets: readonly u8[];
}
/** Nations: Portugal, Spain, Turkey, England, Italy, Holland. */
export const OCEAN_TRADES: readonly OceanTrade[] = [
    { name: "the Caribbean", ports: [[42, 51], [54, 56]], fleets: [0, 3, 0, 3, 0, 3] },
    { name: "India", ports: [[81, 83], [85, 85], [92, 92]], fleets: [3, 0, 0, 0, 0, 0] },
];
/** What merchants do to a port, by investing or by what they buy and sell, counts only for one in so many of them, because so many more of them come. */
export const MERCHANTS_COUNT_IN: u8 = 2;

/** One ship of a fleet becomes better after so many trades of a merchant, or battles that a war fleet or a pirate has won; none gets beyond this step. */
export const BETTER_SHIP = { trades: 4, wins: 2, pirate_wins: 3, last_step: 4 } as const;
/** The next better ship from step 1, 2 and 3, as the numbers of types (SHIPS). */
export type WayUp = readonly [second: u8, third: u8, fourth: u8];
/** By the nation, as above: for merchants, for convoys, and for the other war fleets. */
export const WAYS_UP: Readonly<Record<"merchants" | "convoys" | "voyaging" | "pirates", readonly WayUp[]>> = {
    merchants: [[8, 9, 10], [8, 9, 10], [8, 11, 20], [8, 9, 10], [3, 9, 20], [8, 9, 10]],
    convoys: [[13, 19, 20], [13, 19, 20], [3, 19, 20], [13, 9, 10], [3, 21, 20], [13, 9, 10]],
    voyaging: [[13, 9, 10], [13, 9, 10], [3, 11, 20], [13, 9, 10], [3, 9, 20], [13, 9, 10]],
    pirates: [[13, 9, 10], [3, 11, 20]], // those of the Caribbean, and those of Algiers and Tunis
};

/** A patrol sails to so many ports of its nation, out of those nearest to the capital, and stays in front of each for so many days. */
export const PATROL = { ports: 3, nearest: 6, days: 5 } as const;
/** Tiles: a patrol goes after somebody who hunts a fleet of its nation only if he is so near, about five days of sailing. */
export const PATROL_REACH: u16 = 80;
/**
 * A war fleet that sees a pirate at most so many tiles away goes after him, for so many steps of the time, a day. If it hasn't caught him by then it lets him go, and doesn't go after him again for so many days. Out of
 * the hero's sight one that is as fast as he is catches him once in so many times (`luck`), a faster one more often.
 */
export const CHASE = { sees: 4, steps: 72, rest_days: 7, luck: 4 } as const;
/** All six nations have more fleets at sea, so they meet more often: only one battle in so many between two of their fleets costs friendship. */
export const BATTLES_COUNT_IN: u8 = 6;

/** Merchants who leave home with an escort are rich: gold in hundreds, by the power of their nation, */
export const RICH_GOLD = { least: 500, most: 1000, power: 4 } as const;
/** and on the way home they carry goods that are worth so much in Europe, in thousands of gold. */
export const RICH_GOODS = { least: 50, most: 100 } as const;
/** By the part of the world where they were: Europe, the New World, West Africa, East Africa, the Middle East, India, Southeast Asia, the Far East. One of these goods. */
export const PRECIOUS_GOODS: readonly (readonly u8[])[] = [
    [43, 36, 37], // Glassware, Art, Carpets
    [31, 32], // Gold, Silver
    [31, 28], // Gold, Ivory
    [31, 28],
    [37, 27, 39], // Carpets, Amber, Perfume
    [0, 1, 2, 3], // Clove, Cinnamon, Pepper, Nutmeg
    [0, 1, 3],
    [22, 29, 42], // Silk Cloth, Pearls, Porcelain
];

/** The home ports of the pirates 61 to 69: Caracas, Cartagena, Havana, Margarita, twice Algiers, three times Tunis. Who has lost his fleet begins again there. */
export const PIRATE_HOMES: readonly u8[] = [42, 43, 44, 45, 4, 4, 5, 5, 5];
/**
 * Pirates hunt at most so many tiles from their home port, about five days of sailing: `waters`. They sail from one of so many ports there to the next (`calls`), stay in front of it for a day or two (`stays_in`: they
 * stay another one once in so many times), and go after somebody at most so many tiles away (`hears`).
 * One day in so many they give up (`gives_up_in`), and whom they have lost they leave alone for so many days (`rest_days`).
 */
export const PIRATES = { waters: 80, calls: 5, stays_in: 2, hears: 30, gives_up_in: 8, rest_days: 7 } as const;
/** So many days a pirate lies in port after he has robbed a merchant or the hero, or was beaten. */
export const LIES_LOW: u8 = 60;
/** A pirate wants bigger prey than himself: so many times in a hundred he goes after a hero whose ships are on average on the same step of the war track (SHIPS) or a higher one, less than one step lower, less than two, and more. */
export const HERO_AS_PREY: readonly u8[] = [100, 50, 25, 10];
/**
 * These two pirates by turns sail to a port in one of these parts of the world (port_economy_t.region): West Africa, East Africa, the Middle East, India, Southeast Asia, the Far East. Who has found nobody in so many
 * `days` sails home. Few fleets come there, so he hunts farther around that port than at home, and hears of prey from farther away.
 */
export const RAIDS = { fleets: [67, 68], regions: [2, 3, 4, 5, 6, 7], days: 30, waters: 160, hears: 80 } as const;
