// What Safari does with the saved games of a page: it deletes them when the page hasn't been opened for seven days on which Safari was used. Not if the page is on the home screen of the iPhone or
// iPad and is started from there; there it has saved games of its own. (All browsers on these devices are Safari inside.)

/** Is this page in a browser that deletes them? */
export function forgetsSaves(): boolean {
    const isSafari = "GestureEvent" in globalThis, { standalone } = navigator as Navigator & { readonly standalone?: boolean };
    return isSafari && standalone !== true && !matchMedia("(display-mode: standalone)").matches;
}

/** What the player can do about it. */
export const FORGETS_SAVES = "Safari deletes your saved games when you don't open this page for a week. "
    + (navigator.maxTouchPoints > 0
        ? "Tap Share, then Add to Home Screen, and play from there: that keeps them. Or download them in the settings from time to time."
        : "Download them in the settings (F9) from time to time.");

/** Asks the browser not to delete them when the disk is full. Firefox would show the player a question about it, so there it stays as it is. */
export function askToPersist(): void {
    if (!("mozInnerScreenX" in globalThis)) {
        void navigator.storage?.persist?.().catch(() => false);
    }
}
