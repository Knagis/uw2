// While only the computer plays, the game may run faster than the player has chosen (option `quick_battles`). That is a matter of the host's speed and changes no results: the same time passes in
// the game, with the same reads, only in less of the real time (decomp repo, docs/port/architecture.md 12.4, R2).

/**
 * The game runs at least at this speed: virtual seconds per real second. 0: at the player's own. LiveHost looks at it.
 * @unsaved a game never goes on from the middle of such a stretch: hurry and take_time give it back, also when the game goes back
 */
export let least_speed = 0;

function during<T>(speed: number, what: () => T): T {
    const before = least_speed;
    least_speed = speed;
    try {
        return what();
    } finally {
        least_speed = before;
    }
}

/** Runs `what` at `speed` times the original's speed, or at the player's own if that is higher. */
export const hurry = <T>(speed: number, what: () => T): T => during(speed, what);

/** Within hurry: runs `what` at the player's own speed, because he wants to see it or is asked something. */
export const take_time = <T>(what: () => T): T => during(0, what);
