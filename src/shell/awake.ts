// Keeps the screen of a phone or a laptop on while the game runs: at sea nobody touches it for minutes. The browser takes that back whenever the page can't be seen, and it can refuse it, e.g.
// when the battery is low; then the screen goes dark as always.

/** So long after the last key or touch: whoever has put the phone away shall not find it empty. */
const PATIENCE_MS = 10 * 60_000;
/** After a refusal it doesn't ask again for so long. */
const AGAIN_MS = 60_000;

/** What it needs of the browser: navigator.wakeLock. */
export interface WakeLocks {
    request(type: "screen"): Promise<{ release(): Promise<void>; addEventListener(type: "release", listener: () => void): void }>;
}

export class Awake {
    readonly #locks: WakeLocks | undefined;
    #lock: Awaited<ReturnType<WakeLocks["request"]>> | undefined;
    #isAsking = false;
    #touchedAt = -Infinity;
    #notBefore = -Infinity;

    /** Undefined: the browser can't do it. */
    public constructor(locks: WakeLocks | undefined) {
        this.#locks = locks;
    }

    /** The player has done something. */
    public touched(now: number): void {
        this.#touchedAt = now;
    }

    /** Once per frame of the browser. `runs`: the game runs and can be seen. */
    public frame(now: number, runs: boolean): void {
        const wanted = runs && now - this.#touchedAt < PATIENCE_MS;
        if (this.#isAsking || wanted === (this.#lock !== undefined)) {
            return;
        }
        if (!wanted) {
            void this.#lock!.release().catch(() => {});
            this.#lock = undefined;
        } else if (this.#locks && now >= this.#notBefore) {
            this.#isAsking = true;
            this.#locks.request("screen").then((lock) => {
                this.#lock = lock;
                lock.addEventListener("release", () => {
                    if (this.#lock === lock) {
                        this.#lock = undefined;
                    }
                });
            }, () => (this.#notBefore = now + AGAIN_MS)).finally(() => (this.#isAsking = false));
        }
    }
}
