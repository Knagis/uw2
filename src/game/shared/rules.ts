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
