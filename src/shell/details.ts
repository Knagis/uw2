// The exact rules of an option, which the settings show behind its link "Details" (decomp repo, docs/port/earned_ships.md, 4). The numbers are those that the game itself uses
// (shared/rules.ts), so the page and the game can't differ. Texts only; details_page.ts shows them.
import type { OptionId } from "../game/main_exe/options.ts";
import {
    BETTER_SHIP, CERTAIN_FROM, DAYS_THERE, ECONOMY_A_LEVEL, FULL_FAME_FROM, HERO_AS_PREY, LETTER_PERCENT, LEVELS_ABOVE, LIES_LOW, NEGOTIATION_PERCENT, ONE_OFFER_IN, OTHER_FAME_IN, PATRON_GOLD, PILOT_LEVELS, PILOT_LEVELS_COUNT, POINTS_WANTED, PORTS_WANTED, RAIDS, RICH_GOLD, ROYAL_COST, royal_level, ROYAL_PAYS, RULER_RAISES_TO, RULER_SHIPS, SHIPS,
    type RulerShips, type ShipSteps, STEPS, SUPPORT_COSTS, third_of_titles, TITLES, TRACKS, TREASURE_FAME, TREATY_PERCENT,
} from "../game/shared/rules.ts";

export interface Table {
    readonly head: readonly string[];
    readonly rows: readonly (readonly string[])[];
}
/** A paragraph, a list, or a table. */
export type Block = string | readonly string[] | Table;

const number = (n: number): string => n.toLocaleString("en-US");
const NEVER = "–", NOTHING = "–";
const NUMBERS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"] as const;
const in_words = (n: number): string => NUMBERS[n] ?? number(n);

/** From the second step on; everybody has the first one. The page calls the steps of the ships tiers. */
const LATER_STEPS = STEPS.slice(1).map((step, i) => ({ ...step, step: String(i + 2) }));

const lowest = (ship: ShipSteps): number => Math.min(...TRACKS.flatMap((track) => ship[track] ?? []));
/** All its steps together. */
const sum = (ship: ShipSteps): number => TRACKS.reduce((all, track) => all + (ship[track] ?? STEPS.length + 1), 0);
/** Those that are open first come first. */
const EARNED = SHIPS.filter((ship) => lowest(ship) > 1).toSorted((a, b) => lowest(a) - lowest(b) || sum(a) - sum(b));
const listOf = (words: readonly string[]): string => `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

const ships: readonly Block[] = [
    "Ships have tiers from 1 to 5, for trade, war and adventure. A Shipyard sells you a ship, new or used, once you have reached its tier in any one of them, or have its title.",
    { head: ["Tier", "Fame", "or level"], rows: LATER_STEPS.map(({ step, fame, level }) => [step, number(fame), String(level)]) },
    [
        "Trade: your trade fame, and your Navigation Level.",
        "War: your piracy fame, and your Battle Level.",
        "Adventure: your adventure fame, and your Navigation Level.",
    ],
    "The better of the two decides; they don't add up. Your mates' levels don't count.",
    { head: ["Ship", "Trade", "War", "Adventure", "or title"], rows: EARNED.map((ship) => [ship.name, ...TRACKS.map((track) => String(ship[track] ?? NEVER)), TITLES[ship.title]!]) },
    `Everybody can buy the ${listOf(SHIPS.filter((ship) => lowest(ship) === 1).map(({ name }) => name))}.`,
    "There are two options to buy a ship one tier above yours:",
    [
        "A Letter of Marque that you carry with you: for your war tier, in the ports of its nation.",
        "Being the patron of a Shipyard: in that port, whoever it belongs to. You become its patron by investing in the Shipyard:",
    ],
    { head: ["Tier", "Gold"], rows: PATRON_GOLD.map((gold, i) => [`${i + 1} → ${i + 2}`, number(gold)]) },
    "These limits do not apply to ships that you capture, are gifted or have already ordered before enabling this option. The price and what a port can build are as before.",
];

/** For 1 % of the support, and for all that a nation needs to own a port. */
const OWNS_FROM = 75, EXAMPLES = [200, 500, 1000];
const ports: readonly Block[] = [
    "A port brings you trade fame only the first time that your gold wins it for your nation: as much as its Economy and Industry together.",
    ...(SUPPORT_COSTS > 1 ? [
        `Support for your nation costs ${in_words(SUPPORT_COSTS)} times as much gold as in the original, by the port's Economy in the Market and by its Industry in the Shipyard. With ${OWNS_FROM}\u00A0% the port is yours:`,
        { head: ["Economy or Industry", "1 %", `${OWNS_FROM} %`], rows: EXAMPLES.map((level) => [number(level), number(level * SUPPORT_COSTS), number(level * SUPPORT_COSTS * OWNS_FROM)]) },
    ] : []),
];

const jobs: readonly Block[] = [
    "Each job has a level. You can access better and bigger jobs by increasing either your trade fame or your title. For example, the higher level jobs involve more expensive goods and require you to travel further. A port has jobs up to the level that its Economy allows; capitals have them all.",
    {
        head: ["Level", "Trade fame", "or title", "Economy", "Days there"],
        rows: STEPS.map(({ fame, title }, i) => [String(i + 1), number(fame), TITLES[title] || NOTHING, number(i * ECONOMY_A_LEVEL), DAYS_THERE[i] === undefined ? `over ${DAYS_THERE.at(-1)}` : `up to ${DAYS_THERE[i]}`]),
    },
    `One job in ${in_words(ONE_OFFER_IN)} is a level higher, and one in ${in_words(ONE_OFFER_IN)} is lower.`,
    `Goods that you buy or transport bring the full trade fame only if there are enough of them: ${listOf(FULL_FAME_FROM.slice(1).map((least, i) => `${number(least)} on level ${i + 2}`))}. Fewer bring less.`,
    "Pirates go by your piracy fame alone, with the same limits, and are never far away.",
];

const third = (title: number, by_third: readonly number[]): string => number(by_third[third_of_titles(title)]!);
const ruler: readonly Block[] = [
    "Which mission your ruler has for you goes by your greatest fame:",
    [
        "Trade: goods, or allied ports.",
        "Piracy: a captain to beat.",
        "Adventure: discoveries, or from Squire on a treasure.",
    ],
    `One in ${in_words(OTHER_FAME_IN)} goes by another fame of yours, if that is high enough. With a title, ${LETTER_PERCENT + TREATY_PERCENT}\u00A0% are a letter or a treaty instead.`,
    "What he wants goes by your title. Days is how far away he sends you at most, and Gold what his goods cost at most.",
    {
        head: ["Title", "Days", "Gold", "Ports", "Discoveries"],
        rows: TITLES.slice(0, -1).map((title, i) => {
            const level = royal_level(i), days = DAYS_THERE[level - 1];
            return [title || "none", days === undefined ? "any" : String(days), number(ROYAL_COST[level - 2]!), third(i, PORTS_WANTED), i < CERTAIN_FROM ? `${third(i, POINTS_WANTED)} points` : "by name"];
        }),
    },
    [
        `Goods: about as much as your fleet can carry, but at least ${number(FULL_FAME_FROM[1]!)} to ${number(FULL_FAME_FROM.at(-1)!)}, by your title. You can bring them in parts. He pays ${ROYAL_PAYS}\u00A0% of what they cost.`,
        "Discoveries: you get the fame that a collector would give you.",
        "By name: one certain discovery. A collector with whom you have a contract tells you more about it under Rumor. Selling it to one counts as giving up.",
        `Treasure: the Guild sends you to two towns for it. Beside the gold it brings ${number(TREASURE_FAME)} adventure fame.`,
        "Letter: fetch it from the Guild of a distant port and take it to the other ruler.",
        "Treaty: the other ruler signs it and names a distant port, whose Guild has to read it out.",
        "Captain: the higher your piracy fame, the stronger he is, and the farther away he can be. The guests in any Pub know where he is.",
    ],
    "For a captain you get your nation's Letter of Marque with the title, for goods its Tax Free Permit. If you have it already, you get that of another nation that likes you.",
    "The first refusal in a year is free. Any other, and giving up, costs half of your trade and piracy fame.",
];

/** The titles with these ships, "Squire, Knight". */
const titles_of = ({ titles }: RulerShips): string => titles.map((title) => TITLES[title]).join(", ");
const gifts: readonly Block[] = [
    "Each title from Squire on brings you one ship, whichever ruler you serve. Which one goes by your title and your greatest fame:",
    { head: ["Title", "Tier", "Trade fame", "Piracy fame", "Adventure fame"], rows: RULER_SHIPS.map((row) => [titles_of(row), String(row.tier), ...TRACKS.map((track) => SHIPS[row[track]]!.name)]) },
    [
        "Hull: Beech for the first of the two titles, Copper for the second, which makes it a fifth more durable.",
        `Your ruler never gives you anything worse than the worst ship of your fleet: if all your ships are of a higher tier, so is his, up to tier ${RULER_RAISES_TO}. The details of "Bigger ships must be earned" list the tiers.`,
        "Ask for the ship in the Palace with Ship. If several wait for you, you get the one for the lowest title first.",
        "It is brought to the dock of the Harbor there. Fetch it with Moor: Commission needs a mate as its captain, Exchange swaps it for one of your ships.",
        "It is new, but has no guns and no crew.",
        "If your nation stops liking you, the ships that you haven't asked for are gone.",
    ],
    "The small ships that a ruler gives every month in the original are gone while this is on.",
];

const officers: readonly Block[] = [
    "Your Chief Navigator sails:",
    [
        "Auto Sail needs your Chief Navigator's Celestial Navigation. Your own doesn't count there.",
        `On your own ship the higher Navigation Level of you two counts, but at most ${in_words(LEVELS_ABOVE)} levels more than yours: for its speed, in storms, and when you flee from attackers.`,
        "Only your Chief Navigator warns you of bad weather. The better Luck of you two keeps it away.",
        "Learns navigation twice as fast as other mates, like a captain.",
    ],
    "Your First Mate fights and looks after the crew:",
    [
        "In battles on your own ship the better of you two counts for Leadership, Swordplay and Battle Level, and one of you with Gunnery is enough.",
        "Gets the same battle experience there as you.",
        "The better Luck of you two keeps rats and scurvy away, the higher Navigation Level only rats. On your own ship fewer sailors die of scurvy if one of you has much Knowledge.",
    ],
    "Your Bookkeeper sees to the money:",
    [
        `Negotiation, your Bookkeeper's or your own, lets you haggle a ship down by another ${NEGOTIATION_PERCENT}\u00A0% of its price.`,
        "In the Market your Bookkeeper's Negotiation is as good as yours.",
    ],
];

const PILOTS = [
    "from port to port, and often not the shortest route.",
    "fewer mistakes, longer stretches between ports, and along coasts without ports.",
    "still fewer mistakes, still longer stretches.",
    "across the open sea, not too far from the ports, with the winds and currents.",
    "anywhere, and always the quickest route.",
] as const;
const navigators: readonly Block[] = [
    `Auto Sail goes by the points of your navigator: the average of Seamanship and Knowledge, plus the Navigation Level, but at most ${in_words(PILOT_LEVELS_COUNT)}. That is your Chief Navigator, or your First Mate while "More distinct chief mates" is off.`,
    PILOT_LEVELS.map(({ points }, i) => `Level ${i + 1}${points > 0 ? `, from ${number(points)} points on` : ""}: ${PILOTS[i]!}`),
    [
        "The ports are only landmarks: they have to be on your map, but the fleet doesn't call there.",
        "Nobody finds a route through parts of the world that your map doesn't show.",
        `Poor navigators expect too few days, on level 1 up to ${PILOT_LEVELS[0]!.hopeful}\u00A0% too few. On level ${PILOT_LEVELS.length} they are right, except for bad weather.`,
    ],
];

const PRICES_IN = 100; // fleet_t.money is in hundreds of gold
/** By how many tiers his ships are better, as HERO_AS_PREY. */
const BETTER_BY = ["not better", "less than 1 tier better", "1 to 2 tiers better", "2 tiers better or more"] as const;
const often = (percent: number): string => (percent === 0 ? "never" : percent === 100 ? "always" : `${percent}\u00A0%`);
const seas: readonly Block[] = [
    "Every fleet is really on its way somewhere, as fast as its ships and the wind allow. So you can outrun a slower one that is after you.",
    "Merchants:",
    [
        "Those of Spain, England and Holland trade mostly with the Caribbean, those of Portugal with India.",
        `Many have a war fleet as an escort, which fights at their side. They are rich: ${number(RICH_GOLD.least * PRICES_IN)} to ${number(RICH_GOLD.most * PRICES_IN)} gold, and precious goods on the way home.`,
    ],
    "War fleets:",
    [
        "They escort merchants, patrol in front of their nation's ports, or hunt their enemies.",
        "When one sees a pirate near by, it goes after him. If it is stronger than he is, he flees and has lost you. So with a pirate behind you, look for a war fleet.",
    ],
    "Pirates:",
    [
        "Each hunts within about five days of sailing from his home port. Outside these waters he lets you go.",
        "Their home ports are Tunis (three pirates), Algiers (two), Havana, Caracas, Cartegena and Margarita.",
        "They only hunt you if you have a title. One of those of Algiers may then follow you anywhere.",
        `After a robbery or a defeat a pirate stays in his port for ${LIES_LOW} days.`,
        `The two strongest of Tunis take turns to raid a distant part of the world: Africa, the Middle East, India, Southeast Asia or the Far East. There he looks for prey for up to ${RAIDS.days} days.`,
    ],
    "Pirates want big prey. The better a pirate's ships are than yours, by their average tier for war, the less often he goes after you:",
    { head: ["His ships", "He hunts you"], rows: HERO_AS_PREY.map((percent, i) => [BETTER_BY[i]!, often(percent)]) },
    `The ships of all these fleets get better with trades and won battles, up to tier ${BETTER_SHIP.last_step}. The details of "Bigger ships must be earned" list the tiers.`,
    "A pirate whom the Guild or your ruler wants beaten still waits for you where they say.",
];

/** Those that have more to say than their text in the settings. */
export const DETAILS: Partial<Record<OptionId, readonly Block[]>> = { earned_ships: ships, dearer_ports: ports, guild_jobs: jobs, mate_jobs: officers, navigator_routes: navigators, livelier_seas: seas, royal_missions: ruler, ruler_ships: gifts };
