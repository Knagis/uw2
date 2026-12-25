// What happens in the game, for anyone who wants to know: a logbook, statistics, achievements, tests (decomp repo,
// docs/port/architecture.md 12.4 P4). Read-only, like gfx_trace.ts: listeners never change what the game does. The kinds of events
// grow with the port; a function reports its event when everything about it is decided.
import { g } from "../gen/globals.ts";
import type { DiscoveryId, FleetId, GoodsId, HeroId, ItemId, NationId, PersonId, PortId, ShipSlotId, ShipTypeId, WaitressId } from "../gen/ids.ts";
import type { s16, s32, u16, u8 } from "../x86/int.ts";

/** A new game has begun; nothing of it has been played yet. `name`: what the player called the hero, "Joao Franco". */
export interface NewGame {
    readonly kind: "newGame";
    readonly hero: HeroId;
    readonly name: string;
    readonly port: PortId;
}

/** The hero has come into a port by sea, or begins his story there. Not when a saved game goes on in a port. */
export interface PortEntered {
    readonly kind: "portEntered";
    readonly port: PortId;
}

/** The hero is inside a building and its business begins. Not if a story was all that happened there. `building`: see Building (port/town.ts). */
export interface BuildingEntered {
    readonly kind: "buildingEntered";
    readonly port: PortId;
    readonly building: s16;
}

/** In a port of a hostile nation, men wanted to seize the hero at a door. If he didn't escape, they took this much gold. */
export interface ChasedAtDoor {
    readonly kind: "chasedAtDoor";
    readonly port: PortId;
    readonly nation: NationId;
    readonly escaped: boolean;
    readonly gold: s32;
}

/** The hero has bought goods in the market, or sold them. `price`: for one, as agreed. */
export interface GoodsTraded {
    readonly kind: "goodsBought" | "goodsSold";
    readonly port: PortId;
    /** The place of the ship in the fleet. */
    readonly ship: ShipSlotId;
    readonly goods: GoodsId;
    readonly amount: s32;
    readonly price: u16;
}

/** The hero has invested gold in the market or the shipyard of a port. `support`: percent of the port that support his nation now, 0 for a pirate. */
export interface Invested {
    readonly kind: "invested";
    readonly port: PortId;
    /** See Building (port/town.ts). */
    readonly building: s16;
    readonly gold: u16;
    readonly support: u8;
}

/** A port belongs to another nation now, or to none (NATION_NONE). */
export interface PortChangedHands {
    readonly kind: "portChangedHands";
    readonly port: PortId;
    readonly from: NationId;
    readonly to: NationId;
}

/** The hero has brought gold to the bank or taken it from there. `balance`: what he has in his account afterwards; a debt is negative. */
export interface Banked {
    readonly kind: "goldDeposited" | "goldWithdrawn" | "goldBorrowed" | "debtRepaid";
    readonly port: PortId;
    readonly gold: s32;
    readonly balance: s32;
}

/** The hero has bought an item in the Item Shop, or sold one; or he has bought the map of a treasure from a guest of the Pub. */
export interface ItemTraded {
    readonly kind: "itemBought" | "itemSold";
    readonly port: PortId;
    readonly item: ItemId;
    readonly price: s32;
}

/** The hero has given gold to a church or a mosque. `luckier`: it was enough to make him luckier; he isn't told. */
export interface Donated {
    readonly kind: "donated";
    readonly port: PortId;
    readonly gold: s32;
    readonly luckier: boolean;
}

/** The hero has paid for a ship. `is_new`: it will be built now and can't be used before shipDelivered; else it's a used one. `name`: "Victoria". */
export interface ShipBought {
    readonly kind: "shipBought";
    readonly port: PortId;
    readonly type: ShipTypeId;
    readonly name: string;
    readonly gold: s32;
    readonly is_new: boolean;
}

/** A ship that was built for the hero is finished and has joined his fleet. */
export interface ShipDelivered {
    readonly kind: "shipDelivered";
    readonly port: PortId;
    readonly type: ShipTypeId;
    readonly name: string;
}

/** The hero has sold a ship, or given it in part payment for another one, which counted as much as this gold. */
export interface ShipSold {
    readonly kind: "shipSold";
    readonly port: PortId;
    readonly type: ShipTypeId;
    readonly name: string;
    readonly gold: s32;
}

/** A mate was unhappy and has left the hero in this port. */
export interface MateLeft {
    readonly kind: "mateLeft";
    readonly port: PortId;
    readonly mate: PersonId;
}

/** The fleet sails out to sea. `days`: for how long it has water and food. */
export interface PortLeft {
    readonly kind: "portLeft";
    readonly port: PortId;
    readonly days: s16;
}

/** The hero has recruited so many sailors in the Pub, and they are on board. `gold`: what they cost. */
export interface SailorsHired {
    readonly kind: "sailorsHired";
    readonly port: PortId;
    readonly sailors: u16;
    readonly gold: s32;
}

/** The hero has got rid of one of his ships, with everything on board. `name`: "Victoria". */
export interface ShipScrapped {
    readonly kind: "shipScrapped";
    readonly type: ShipTypeId;
    readonly name: string;
}

/** A ship of the fleet has another captain. If two captains change places, that's two of these. */
export interface CaptainChanged {
    readonly kind: "captainChanged";
    /** The place of the ship in the fleet. */
    readonly ship: ShipSlotId;
    readonly captain: PersonId;
}

/** A mate has another duty: first mate, bookkeeper or chief navigator (see Post in main_exe/core/crew.ts). Captains: captainChanged. */
export interface DutyAssigned {
    readonly kind: "dutyAssigned";
    readonly mate: PersonId;
    readonly post: u8;
}

/** A mate gets higher wages from now on: so much gold a month. */
export interface WagesRaised {
    readonly kind: "wagesRaised";
    readonly mate: PersonId;
    readonly wages: u16;
}

/** The hero has sent away so many sailors. */
export interface SailorsDismissed {
    readonly kind: "sailorsDismissed";
    readonly sailors: u16;
}

/** The hero has lost so many sailors at once, on all his ships together. */
export interface SailorsLost {
    readonly kind: "sailorsLost";
    readonly sailors: u16;
}

/** Somebody sails with the hero from now on, hired in the Pub or the Lodge. `wage`: gold per month. */
export interface MateHired {
    readonly kind: "mateHired";
    readonly port: PortId;
    readonly mate: PersonId;
    readonly wage: u8;
}

/** The hero has found the man who owes gold to the bank. `port`: 255 at sea (option `guild_jobs`). `gold`: what he paid; 0: he ran away to another port, and the hero isn't told which, or he has refused. */
export interface DebtorMet {
    readonly kind: "debtorMet";
    readonly port: PortId;
    readonly debtor: PersonId;
    readonly gold: s32;
}

/** The hero has told a waitress about a discovery. `affection`: how much she likes him now, 0 to 100; he isn't told. */
export interface StoryTold {
    readonly kind: "storyTold";
    readonly port: PortId;
    readonly waitress: WaitressId;
    readonly discovery: DiscoveryId;
    readonly affection: u8;
}

/** The hero has given an item to a waitress. `affection`: as in StoryTold. */
export interface GiftGiven {
    readonly kind: "giftGiven";
    readonly port: PortId;
    readonly waitress: WaitressId;
    readonly item: ItemId;
    readonly affection: u8;
}

/**
 * In a palace the guards wanted to seize the hero, whom this nation hates. If he didn't escape, the ruler took this much gold, and some of his
 * account.
 */
export interface Arrested {
    readonly kind: "arrested";
    readonly port: PortId;
    readonly nation: NationId;
    readonly escaped: boolean;
    readonly gold: s32;
}

/** The hero serves another nation now. `from`: NATION_NONE for a pirate. */
export interface Defected {
    readonly kind: "defected";
    readonly port: PortId;
    readonly from: NationId;
    readonly to: NationId;
}

/** A ruler has given the hero a letter of marque. */
export interface LetterOfMarque {
    readonly kind: "letterOfMarque";
    readonly port: PortId;
    readonly nation: NationId;
    readonly item: ItemId;
}

/** The hero has a tax free permit for the markets of this nation. `price`: 0 for a friend of his own ruler. */
export interface TaxFreePermit {
    readonly kind: "taxFreePermit";
    readonly port: PortId;
    readonly nation: NationId;
    readonly item: ItemId;
    readonly price: s32;
}

/** The hero's ruler has given him gold. */
export interface GoldFromRuler {
    readonly kind: "goldFromRuler";
    readonly port: PortId;
    readonly nation: NationId;
    readonly gold: s32;
}

/** The hero's ruler has given him a ship. It is in the Shipyard of this port; shipDelivered follows when he gets it. */
export interface ShipFromRuler {
    readonly kind: "shipFromRuler";
    readonly port: PortId;
    readonly nation: NationId;
    readonly type: ShipTypeId;
    readonly name: string;
}

/** The hero has taken on a job in the Guild. `job`: one of Job (main_exe/port/job.ts), from 1 = transport goods to 5 = collect a debt. */
export interface JobTaken {
    readonly kind: "jobTaken";
    readonly port: PortId;
    readonly job: u8;
}

/** The job from the Guild, or the mission for a ruler, is over: done, too late, or given up. `job`: see Job (port/job.ts). */
export interface JobEnded {
    readonly kind: "jobEnded";
    readonly job: u8;
}

/** The hero's own story has come to another part or chapter. `chapter` 255: it's over. */
export interface StoryAdvanced {
    readonly kind: "storyAdvanced";
    readonly hero: HeroId;
    readonly chapter: u8;
    readonly part: u8;
}

/** Somebody has joined the hero's crew because his story wants it. */
export interface MateJoined {
    readonly kind: "mateJoined";
    readonly mate: PersonId;
}

/** The hero sells his discoveries or his charts to this person from now on. */
export interface ContractSigned {
    readonly kind: "contractSigned";
    readonly port: PortId;
    readonly with: "collector" | "cartographer";
}

/** A collector has paid for a discovery. `fame`: how much adventure fame the hero got. */
export interface DiscoverySold {
    readonly kind: "discoverySold";
    readonly port: PortId;
    readonly discovery: DiscoveryId;
    readonly gold: s32;
    readonly fame: u16;
}

/** A cartographer has paid for the areas of the world that the hero has charted. `fame`: how much adventure fame he got. */
export interface ChartsSold {
    readonly kind: "chartsSold";
    readonly port: PortId;
    readonly areas: u16;
    readonly gold: s32;
    readonly fame: u16;
}

/** The hero has learned something. `skill`: 4 Gunnery, 8 Cartography, 16 Celestial Navigation. */
export interface SkillLearned {
    readonly kind: "skillLearned";
    readonly port: PortId;
    readonly skill: u8;
    readonly price: u16;
}

/** A round of a game in the Pub is over. `won`: how much more gold the hero has than before it; negative if he lost. */
export interface Gambled {
    readonly kind: "gambled";
    readonly port: PortId;
    readonly game: "blackjack" | "dice";
    readonly bet: s32;
    readonly won: s32;
}

/** The month's end: the hero's Tax Free Permit for a nation is not valid any more, and gone. Nobody tells him. */
export interface PermitExpired {
    readonly kind: "permitExpired";
    readonly item: ItemId;
}

/**
 * The month's end: what the bank gives the hero, or what it adds to his debt (then `gold` is negative). `balance`: what he has in his account
 * afterwards.
 */
export interface Interest {
    readonly kind: "interest";
    readonly gold: s32;
    readonly balance: s32;
}

/**
 * The month's end: the mates got their wages, or nobody got anything because the hero hasn't enough gold: `owed` is what it would have been. In a
 * port nobody tells him.
 */
export interface WagesPaid {
    readonly kind: "wagesPaid";
    readonly gold: s32;
    readonly owed: s32;
}

/** A night at sea: the last food or water of the fleet is gone. */
export interface SuppliesRanOut {
    readonly kind: "suppliesRanOut";
    readonly food: boolean;
    readonly water: boolean;
}

/** Bad weather is coming up: in four hours the fleet is in it. `weatherEnded`: it is over. Nothing is said if the fleet gets into a port first. */
export interface WeatherChanged {
    readonly kind: "weatherBegan" | "weatherEnded";
    readonly weather: "storm" | "calm" | "fog";
}

/** There are rats on board now, or the crews have scurvy. What ends it is `itemUsedUp` (rat poison, lime juice) or the next port. */
export interface IllnessCame {
    readonly kind: "ratsCame" | "scurvyCame";
}

/**
 * The hero has lost a ship, with everybody on board. `cause`: a storm, a dangerous area ("missing"), the event at sea ("vanished"), a battle ("sunk"), or its captain has
 * sailed away with it in a battle ("deserted"). `captain_lost`: he is gone as well; else he is an ordinary mate now.
 */
export interface ShipLost {
    readonly kind: "shipLost";
    readonly cause: "storm" | "missing" | "vanished" | "sunk" | "deserted";
    readonly type: ShipTypeId;
    readonly name: string;
    readonly captain: PersonId;
    readonly captain_lost: boolean;
}

/** After a victory: the gold of the enemy's commander, and an item of his. ID_NONE: he had none, or the hero carries 20 already. */
export interface Spoils {
    readonly kind: "spoils";
    readonly gold: s32;
    readonly item: ItemId;
}

/** After a victory one of the enemy's ships has joined the hero's fleet. `name`: the new one, which the player has given it. */
export interface ShipCaptured {
    readonly kind: "shipCaptured";
    readonly type: ShipTypeId;
    readonly name: string;
    readonly captain: PersonId;
}

/** After a victory: what the enemy's ships had on board. The player loads of it what he wants. `goods`: ID_NONE = only supplies. */
export interface GoodsTaken {
    readonly kind: "goodsTaken";
    readonly water: u16;
    readonly food: u16;
    readonly lumber: u16;
    readonly shot: u16;
    readonly goods: GoodsId;
    readonly amount: u16;
}

/** Because of a battle a nation likes the hero more, or less (then `by` is negative). It's a number from 0 to 200, of which the game shows 100 less. */
export interface FriendshipChanged {
    readonly kind: "friendshipChanged";
    readonly nation: NationId;
    readonly by: s16;
}

/** The hero has fought against his own nation, and it has taken his title away: 1 to 9. */
export interface TitleLost {
    readonly kind: "titleLost";
    readonly nation: NationId;
    readonly title: u8;
}

/** The hero has fought against his own nation, and it has sent him away. He is a pirate now and has no title. */
export interface Exiled {
    readonly kind: "exiled";
    readonly nation: NationId;
}

/** After a battle with the hero this commander has no fleet any more. */
export interface CommanderBeaten {
    readonly kind: "commanderBeaten";
    readonly commander: PersonId;
    readonly fleet: FleetId;
}

/** The hero's fleet meets an enemy's, and the battle is on the board. It can still end before the first turn: somebody gives up or gets away, or a story cancels it. */
export interface BattleBegan {
    readonly kind: "battleBegan";
    readonly attacker: PersonId;
    readonly defender: PersonId;
    /** ID_NONE: nobody does. */
    readonly helps_attacker: PersonId;
    readonly helps_defender: PersonId;
    /** How many ships these four have. */
    readonly ships: readonly [u8, u8, u8, u8];
}

/** The battle is over; what becomes of the hero and of the beaten follows. */
export interface BattleEnded {
    readonly kind: "battleEnded";
    readonly attacker: PersonId;
    readonly defender: PersonId;
    /** See Outcome (main_exe/battle/units.ts), e.g. 4: the hero has won. */
    readonly outcome: u8;
    /** How many turns of 20 minutes it took, also counting the last one. 0: there was no fight. */
    readonly turns: u8;
}

/** A duel begins, in a battle or in a story. With the same opponent in the same battle it goes on with the old `points`, else with 100. Weapons and armours: ID_NONE = none. */
export interface DuelBegan {
    readonly kind: "duelBegan";
    readonly opponent: PersonId;
    /** Else the opponent has challenged the hero. The challenger attacks first. */
    readonly challenged_by_hero: boolean;
    /** Of the hero; the opponent has the rest to 200. */
    readonly points: u16;
    readonly weapon: ItemId;
    readonly armour: ItemId;
    readonly opponent_weapon: ItemId;
    readonly opponent_armour: ItemId;
}

/** Somebody has attacked in a duel. */
export interface DuelStrike {
    readonly kind: "duelStrike";
    readonly opponent: PersonId;
    /** The hero was it who attacked. */
    readonly by_hero: boolean;
    /** 0 Thrust, 1 Slash, 2 Strike. */
    readonly attack: u8;
    /** 0 Parry, 1 Block, 2 Dodge. */
    readonly defence: u8;
    /** How many points it takes; 0: it was warded off. */
    readonly damage: u16;
    /** Of the hero, afterwards. */
    readonly points: u16;
}

/** A duel is over; after 20 attacks nobody has won. `points`: the hero's. */
export interface DuelEnded {
    readonly kind: "duelEnded";
    readonly opponent: PersonId;
    readonly result: "won" | "lost" | "undecided";
    readonly points: u16;
}

/** The fleet has met with something strange: 0 sirens, 1 kraken, 2 vanishing ship, ... (`SeaEvent` in main_exe/sea/sea_events.ts). */
export interface MetAtSea {
    readonly kind: "metAtSea";
    readonly what: u8;
}

/** The lookout has seen a port that the hero didn't know, or a village. */
export interface PortSighted {
    readonly kind: "portSighted";
    readonly port: PortId;
}
export interface VillageSighted {
    readonly kind: "villageSighted";
    readonly discovery: DiscoveryId;
}

/**
 * Two of the computer's fleets have fought somewhere, and nobody saw it. How many ships each has lost, and whether its commander has no fleet any
 * more.
 */
export interface FleetsFought {
    readonly kind: "fleetsFought";
    readonly attacker: PersonId;
    readonly defender: PersonId;
    readonly attacker_lost: u8;
    readonly defender_lost: u8;
    readonly attacker_defeated: boolean;
    readonly defender_defeated: boolean;
}

/** The hero's story is over, and the title menu comes back. `reason`: see Ending (main_exe/core/ending.ts), e.g. 16: the year 1554 has begun. */
export interface GameOver {
    readonly kind: "gameOver";
    readonly reason: u16;
}

/** An item was used, and now it's gone: rat poison, balm, ... Looking at a map or a watch doesn't count. */
export interface ItemUsedUp {
    readonly kind: "itemUsedUp";
    readonly item: ItemId;
}

/** The game was saved, or a saved one goes on from here: which of the ten slots, 0 to 9. `time` of a loaded game is that of the moment before. */
export interface GameSaved {
    readonly kind: "gameSaved";
    readonly slot: u8;
    /** By itself, when the hero set sail (option `auto_save`). */
    readonly automatic?: true;
}
export interface GameLoaded {
    readonly kind: "gameLoaded";
    readonly slot: u8;
}

/** A ship in a battle, as BattleShip in battle_scene.ts has it. */
export interface ShipInBattle {
    /** 0 to 39; stays the same during the battle. */
    readonly id: u8;
    readonly whose: "hero" | "helps hero" | "enemy" | "helps enemy";
    /** The number that is written on it. */
    readonly number: u8;
    /** One of the hero's captains; else the commander of the fleet. */
    readonly captain: PersonId;
}

/** A ship has fired at another one. The numbers are what the target has lost: durability and sailors, and perhaps a point of its highest durability, Power and Tacking. */
export interface VolleyFired {
    readonly kind: "volleyFired";
    readonly ship: ShipInBattle;
    readonly target: ShipInBattle;
    readonly durability: u8;
    readonly sailors: u16;
    readonly max_durability: u8;
    readonly power: u8;
    readonly tacking: u8;
}

/** A ship has boarded another one: how many sailors both have lost. */
export interface Boarded {
    readonly kind: "boarded";
    readonly ship: ShipInBattle;
    readonly target: ShipInBattle;
    readonly lost: u16;
    readonly target_lost: u16;
}

/** A ship is out of the battle: it has sunk, has no crew any more and lies in the way, or has sailed away over the edge of the map. */
export interface ShipOut {
    readonly kind: "shipSunk" | "shipCrewless" | "shipLeft";
    readonly ship: ShipInBattle;
}

/**
 * A ship does something else from now on: the player has changed its orders, with Plan or Order; or it has lost its courage, because the flagship of its fleet is in a bad state, and flees. `orders`:
 * UnitOrder in battle/units.ts.
 */
export interface OrdersChanged {
    readonly kind: "ordersChanged";
    readonly ship: ShipInBattle;
    readonly orders: u8;
}

/** The hero or a mate has reached a higher level, `level`. When several at once, this comes once. */
export interface LevelGained {
    readonly kind: "levelGained";
    readonly person: PersonId;
    readonly skill: "navigation" | "battle";
    readonly level: u8;
}

/**
 * A party has gone ashore from the fleet. `village`: the discovery whose village it is; undefined: on open land. Not again when the player comes back to a party that waits
 * there.
 */
export interface Landed {
    readonly kind: "landed";
    readonly village: DiscoveryId | undefined;
}

/** The hero has found what there was to find in a village. A monster is found when it attacks, see sailorsLost. */
export interface DiscoveryFound {
    readonly kind: "discoveryFound";
    readonly discovery: DiscoveryId;
}

/** The hero has dug up a treasure that he had the map of. */
export interface TreasureFound {
    readonly kind: "treasureFound";
    readonly item: ItemId;
}

/** The party has eaten with the people of a village. `friendliness`: how much easier it is to find something there now. */
export interface VillageEntertained {
    readonly kind: "villageEntertained";
    readonly village: DiscoveryId;
    readonly friendliness: u16;
}

/** The party has taken food from a village. `fought_back`: the people there defended it, see sailorsLost. */
export interface VillagePlundered {
    readonly kind: "villagePlundered";
    readonly village: DiscoveryId;
    readonly barrels: u16;
    readonly fought_back: boolean;
}

/** Water from a spring was loaded: barrels. */
export interface WaterLoaded {
    readonly kind: "waterLoaded";
    readonly ship: ShipSlotId;
    readonly barrels: u16;
}

/** A ship was repaired ashore. `value`: 0 durability, 1 tacking, 2 power; `by`: so much more than before. */
export interface ShipRepaired {
    readonly kind: "shipRepaired";
    readonly ship: ShipSlotId;
    readonly value: u8;
    readonly by: u8;
    readonly lumber: u16;
}

/** The title menu opens: when the program starts, and after the end of a game, when its last picture is gone. */
export interface TitleMenu {
    readonly kind: "titleMenu";
}

export type Happening = TitleMenu | NewGame | PortEntered | BuildingEntered | ChasedAtDoor | GoodsTraded | Invested | PortChangedHands | Banked | ItemTraded | Donated
    | ItemUsedUp | GameSaved | GameLoaded | ShipBought | ShipDelivered | ShipSold | MateLeft | PortLeft
    | ShipScrapped | CaptainChanged | DutyAssigned | WagesRaised | SailorsHired | SailorsDismissed | SailorsLost | MateHired | DebtorMet | StoryTold | GiftGiven
    | Arrested | Defected | LetterOfMarque | TaxFreePermit | GoldFromRuler | ShipFromRuler | JobTaken | JobEnded | StoryAdvanced | MateJoined | ContractSigned | DiscoverySold
    | LevelGained | Landed | DiscoveryFound | TreasureFound | VillageEntertained | VillagePlundered | WaterLoaded | ShipRepaired
    | ChartsSold | SkillLearned | Gambled | PermitExpired | Interest | WagesPaid | SuppliesRanOut | WeatherChanged | IllnessCame | ShipLost
    | MetAtSea | PortSighted | VillageSighted | FleetsFought | Spoils | ShipCaptured | GoodsTaken | FriendshipChanged | TitleLost | Exiled | CommanderBeaten | GameOver
    | BattleBegan | BattleEnded | DuelBegan | DuelStrike | DuelEnded | VolleyFired | Boarded | ShipOut | OrdersChanged;

/** When something happened, in the game's calendar. */
export interface GameTime {
    /** 1522, ... */
    readonly year: u16;
    /** 0 = January */
    readonly month: u8;
    /** 0 = the 1st */
    readonly day: u8;
    /** Steps of 20 minutes since midnight. */
    readonly tick: u8;
}

export type GameEvent = Happening & { readonly time: GameTime };
export type GameListener = (event: GameEvent) => void;

/**
 * Reports an event: `gameEvent?.({ ... })`. The time is added. While nobody listens it's undefined, and nothing is put together.
 * @unsaved listeners don't belong to the game
 */
export let gameEvent: ((happening: Happening) => void) | undefined;

/** @unsaved as above */
const listeners = new Map<string, GameListener>();

/** Listen to all events, or stop listening with undefined. `who`: there is one listener of each name, e.g. "game" for what the game's own thread needs (worker/before_battle.ts). */
export function setGameListener(listener: GameListener | undefined, who: "game" | "others" = "others"): void {
    if (listener) {
        listeners.set(who, listener);
    } else {
        listeners.delete(who);
    }
    gameEvent = listeners.size === 0 ? undefined : (happening) => {
        const { year, month, day, tick } = g.date;
        const event = { ...happening, time: { year: year + 1501, month, day, tick } };
        for (const hear of listeners.values()) {
            hear(event);
        }
    };
}
