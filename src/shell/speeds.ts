// How fast the game runs: the player's two speeds in the settings, fast-forward, and standing still. A speed changes no results (decomp repo, docs/port/architecture.md
// 11.2): the game gets the same virtual time and the same reads, only in more or less of the real time.

/** What the player can choose: times the original's speed. */
export const SPEEDS: readonly number[] = [1, 2, 4];

/** Times the original's speed, as the player has chosen them (SPEEDS). The browser remembers them with the other settings (settings.ts). */
export interface Speeds {
    /** Everywhere the fleet doesn't sail: in ports, battles and duels, the menus, messages and stories at sea, ashore, the title menu, the intro and the endings. */
    speed: number;
    /** While the fleet sails: the steps of the time at sea, at anchor too, but nobody ashore and nothing open that waits for the player (InputSource.sailing). */
    atSea: number;
}

/** The speed while the key or the button for it is held, at sea and everywhere else. */
export const FAST_FORWARD = 8;

export interface Moment {
    /** Nobody can see the game, or the page asks something: it stands still. */
    readonly stands: boolean;
    /** The player holds the key or the button for fast-forward. */
    readonly fastForward: boolean;
    /** The game says that the fleet sails now (Device.sailing). */
    readonly sailing: boolean;
}

/** How fast the game runs now: 0 stands still. */
export const speedNow = (chosen: Readonly<Speeds>, { stands, fastForward, sailing }: Moment): number =>
    (stands ? 0 : fastForward ? FAST_FORWARD : sailing ? chosen.atSea : chosen.speed);
