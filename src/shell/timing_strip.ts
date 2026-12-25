// A strip at the bottom of the window that shows the last five seconds (F7): how long the game worked on each tick, how regularly the browser showed a
// picture, when keys came and when the hero took a step. Below it is what went wrong in the last minute, and whose fault it was. It changes nothing in the game.
import { Timings } from "../game/shared/timings.ts";
import type { u16 } from "../game/x86/int.ts";
import type { Game } from "./game.ts";
import type { Pressed } from "./keyboard.ts";
import { element } from "./page.ts";
import { KEPT, ROOM, TimingLog } from "./timing_log.ts";

const WIDTH = 600, HEIGHT = 112;
const PER_MS = WIDTH / KEPT;
/** Height of a millisecond; what takes longer than MOST isn't drawn higher. */
const HIGH = 1.2, MOST = 34;
/** Where the three lanes end, in pixels from above. */
const GAME = 42, PAGE = 86, KEYS = HEIGHT;
const COLORS = {
    line: "#456", text: "#9ab", game: "#6c6", show: "#69c", late: "#ca4", page: "#678", own: "#eee", bad: "#f64",
    unfocused: "#fff2", held: "#468", pressed: "#fff", repeated: "#89a", walks: "#6c6", stands: "#345",
} as const;

/** The text changes so often, in milliseconds. */
const REFRESH = 250;
const HICCUPS_SHOWN = 4;

export class TimingStrip {
    readonly #place = element("timings");
    readonly #canvas: CanvasRenderingContext2D;
    readonly #lines: readonly HTMLElement[];
    #log = new TimingLog();
    #game: Game | undefined;
    #lastFrame = 0;
    #nextText = 0;
    #focused = true;

    public constructor() {
        const canvas = document.createElement("canvas");
        canvas.width = WIDTH;
        canvas.height = HEIGHT;
        this.#canvas = canvas.getContext("2d")!;
        this.#lines = Array.from({ length: 3 + HICCUPS_SHOWN + 1 }, () => document.createElement("div"));
        this.#place.append(canvas, ...this.#lines);
    }

    public get isOpen(): boolean {
        return !this.#place.hidden;
    }

    public toggle(): void {
        this.#place.hidden = !this.#place.hidden;
        this.#restart(this.#game);
    }

    #restart(game: Game | undefined): void {
        this.#game = game;
        game?.timings.take(); // these are too old
        this.#log = new TimingLog();
        this.#log.focus(Timings.now(), this.#focused);
        this.#lastFrame = 0;
    }

    /** The window has got the focus or lost it. Without it the browser gives the page less time, so what comes late then doesn't count. */
    public focus(focused: boolean): void {
        this.#focused = focused;
        this.#log.focus(Timings.now(), focused);
    }

    /** The key was sent to the game. `held`: the direction that the player holds now. */
    public key({ at, heard, repeat }: Pressed, number: number): void {
        if (this.isOpen) {
            this.#log.key({ at: at + performance.timeOrigin, heard: heard + performance.timeOrigin, repeat }, number);
        }
    }

    public hold(direction: u16): void {
        if (this.isOpen) {
            this.#log.hold(Timings.now(), direction);
        }
    }

    /** Call it at the end of every picture of the browser. `frame`: its time, in milliseconds of performance.now(). `own`: how long the page has worked on it. */
    public frame(game: Game | undefined, frame: number, own: number): void {
        if (!this.isOpen) {
            return;
        }
        if (game !== this.#game) {
            this.#restart(game);
        }
        if (this.#lastFrame > 0 && frame - this.#lastFrame < 1000) { // else the page was hidden
            this.#log.frame({ at: frame + performance.timeOrigin, gap: frame - this.#lastFrame, own });
        }
        this.#lastFrame = frame;
        this.#log.receive(game?.timings.take() ?? []);
        const now = Timings.now();
        this.#log.forget(now);
        this.#draw(now);
        if (now >= this.#nextText) {
            this.#nextText = now + REFRESH;
            this.#write(now);
        }
    }

    #draw(now: number): void {
        const canvas = this.#canvas, { works, frames, keys, steps, holds, focusChanges } = this.#log;
        const x = (at: number): number => WIDTH - (now - at) * PER_MS;
        const bar = (color: string, at: number, width: number, bottom: number, height: number): void => {
            canvas.fillStyle = color;
            canvas.fillRect(x(at), bottom - height, Math.max(width * PER_MS, 1.5), height);
        };
        const bad = (at: number): string => (this.#log.hadFocus(at) ? COLORS.bad : COLORS.page);
        canvas.clearRect(0, 0, WIDTH, HEIGHT);
        focusChanges.forEach(({ at, focused }, i) => {
            if (!focused) {
                bar(COLORS.unfocused, at, (focusChanges[i + 1]?.at ?? now) - at, HEIGHT, HEIGHT);
            }
        });
        for (const bottom of [GAME, PAGE]) {
            canvas.fillStyle = COLORS.line;
            canvas.fillRect(0, bottom - ROOM * HIGH, WIDTH, 1);
        }
        for (const { at, game, show, late } of works) {
            let bottom = GAME;
            for (const [color, time] of [[game + show > ROOM ? bad(at) : COLORS.game, game], [COLORS.show, show], [COLORS.late, late]] as const) {
                const height = Math.min(time * HIGH, bottom - (GAME - MOST * HIGH));
                bar(color, at, 0, bottom, height);
                bottom -= height;
            }
        }
        for (const { at, gap, own } of frames) {
            bar(gap > 2 * ROOM ? bad(at) : COLORS.page, at, 0, PAGE, Math.min(gap, MOST) * HIGH);
            bar(COLORS.own, at, 0, PAGE, Math.min(own, MOST) * HIGH);
        }
        holds.forEach(({ at, direction }, i) => {
            if (direction !== 0) {
                bar(COLORS.held, at, (holds[i + 1]?.at ?? now) - at, KEYS - 18, 4);
            }
        });
        for (const { at, repeat } of keys) {
            bar(repeat ? COLORS.repeated : COLORS.pressed, at, 0, KEYS - 10, repeat ? 5 : 8);
        }
        for (const { at, walks, held } of steps) {
            bar(walks ? COLORS.walks : held ? COLORS.bad : COLORS.stands, at, 0, KEYS, 8);
        }
        canvas.fillStyle = COLORS.text;
        canvas.font = "10px system-ui, sans-serif";
        canvas.fillText("Game", 0, 10);
        canvas.fillText("Page", 0, 54);
        canvas.fillText("Keys, steps", 0, KEYS - 14);
    }

    #write(now: number): void {
        const hiccups = this.#log.hiccups.filter(({ unfocused }) => !unfocused), others = this.#log.hiccups.length - hiccups.length;
        const last = hiccups.slice(-HICCUPS_SHOWN).reverse().map(({ until, text }) => `${((now - until) / 1000).toFixed(0)} s ago: ${text()}`);
        const texts = [
            ...this.#log.summary().map((text) => ({ text, className: "" })),
            ...last.map((text) => ({ text, className: "late" })),
            ...(last.length === 0 ? [{ text: "Nothing has come late in the last minute", className: "" }] : []),
            ...(others > 0 ? [{ text: `Not counted: ${others === 1 ? "once" : `${others} times`} while another window was in use. Browsers slow the page down then`, className: "less" }] : []),
        ];
        this.#lines.forEach((line, i) => {
            line.textContent = texts[i]?.text ?? "";
            line.className = texts[i]?.className ?? "";
        });
    }
}
