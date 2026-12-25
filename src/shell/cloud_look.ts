// Everything about the page's clouds that is a matter of taste, in one place, to be changed and tried (decomp repo, docs/port/clouds.md). Lengths are pixels of the game's picture, 16 to a tile;
// times are seconds at the original's speed.

/** A colour out of the picture's palette, so that it follows the light of the day: the game's light one (15) mixed with so much of another one. And how much it covers, 1 all. */
export interface Tint {
    readonly mixed: "sea" | "black" | "white";
    /** From 0, all of the light colour, to 1. */
    readonly share: number;
    readonly covers: number;
}

export const LOOK = {
    // ---------------------------------------------------------------- how many, and how fast
    /** Clouds over the view for each strength of the wind from 0 to 7. */
    number: [0, 1, 2, 2, 3, 4, 4, 5],
    /** Clouds in a storm. */
    inStorm: 11,
    /** How far they drift in a second for each point of the wind's strength. */
    speed: 6,
    /** A storm drives them so many times as fast as its wind (7) would. */
    stormSpeed: 1.5,
    /** How far the mist drifts in a second, whatever the wind is. */
    mistSpeed: 5,
    /** Not all are equally fast: each up to this share faster or slower. */
    uneven: 0.1,
    /** While the game runs faster, they are faster too, but at most so many times. */
    fastest: 2,

    // ---------------------------------------------------------------- how softly
    /**
     * Seconds until most of a new wind has reached them; the whole turn takes about three times as long. The game has a new wind every four hours of its time: every quarter of a second with
     * Sail Delay 0, every two seconds with 10.
     */
    turning: 2,
    /** The same for their number: longer, or some would come and go with each new wind, which often is only a point stronger or weaker for a moment. */
    counting: 6,
    /** Seconds in which a new cloud appears, one too many goes, and mist comes and goes. A storm may be over after a day, 1.5 seconds with Sail Delay 0. */
    appearing: 1.5,
    /** Seconds in which all of them go when the view at sea ends: a battle, a port, a party ashore; and come back afterwards. Beside menus and other windows they stay. */
    leavingView: 0.25,
    backInView: 0.8,
    /** A new cloud that appears inside of the view stays so far away from the hero's ship. */
    fromShip: 24,

    // ---------------------------------------------------------------- the shapes
    /** The width of each shape, 4 to 8 tiles. Each is also drawn mirrored. */
    widths: [64, 70, 76, 82, 88, 94, 100, 106, 112, 118, 124, 128],
    /** Their height, as a share of the width. */
    height: 0.39,
    /** Another number gives other shapes. */
    seed: 115,
    /** In a storm only the shapes from this one on: the large ones. */
    firstInStorm: 5,

    // ---------------------------------------------------------------- colours and transparency
    /** From the thin rim over the shaded underside and the body to where the light falls. */
    fair: [
        { mixed: "sea", share: 0.3, covers: 0.34 }, { mixed: "sea", share: 0.38, covers: 0.56 }, { mixed: "sea", share: 0.15, covers: 0.6 }, { mixed: "sea", share: 0, covers: 0.66 },
    ],
    storm: [
        { mixed: "black", share: 0.45, covers: 0.4 }, { mixed: "black", share: 0.62, covers: 0.66 }, { mixed: "black", share: 0.36, covers: 0.66 }, { mixed: "white", share: 0.12, covers: 0.62 },
    ],
    /** From thin to dense. Two layers of it lie over each other. */
    mist: [
        { mixed: "white", share: 0.55, covers: 0.08 }, { mixed: "white", share: 0.55, covers: 0.16 }, { mixed: "white", share: 0.55, covers: 0.24 }, { mixed: "white", share: 0.55, covers: 0.32 },
    ],
    /** The shadow on the water: how much darker, at its rim and inside, and how far it lies to the right of the cloud and below. */
    shadow: { rim: 0.11, inside: 0.22, right: 14, below: 26 },
    /**
     * It takes the sun: how bright the picture's light colour is, as a share of its white, where there is no shadow yet and where all of it is there. The game's palettes: night and storm 0.45,
     * fog 0.5, dusk 0.9, dawn and day 1.
     */
    sun: { none: 0.55, full: 0.85 },
} as const satisfies { readonly fair: readonly Tint[]; readonly storm: readonly Tint[]; readonly mist: readonly Tint[]; readonly [name: string]: unknown };
