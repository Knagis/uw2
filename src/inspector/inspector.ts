// The diagnostics panel (decomp repo, docs/port/architecture.md 12.4 P9): looks into the running game and never changes it. Loaded when it is
// opened for the first time.
//
// It sees the game's memory directly, because page and Worker share it, through the same records and names as the game's own code (`g`,
// gen/types.ts). Everything else comes as a Report with every picture while the panel is open. Each tab is a View (view.ts).
import { ds, ram } from "../game/machine/mem.ts";
import { HEIGHT, WIDTH } from "../game/shared/front_buffer.ts";
import type { Report } from "../game/shared/report.ts";
import type { Game } from "../shell/game.ts";
import { element } from "../shell/page.ts";
import type { Presenter } from "../shell/present.ts";
import type { Area } from "./drawn.ts";
import { make, seconds, setText, type Tools, type View } from "./view.ts";
import { DrawingView } from "./views/drawing.ts";
import { GameView } from "./views/game.ts";
import { eventsView, textsView } from "./views/logs.ts";
import { MemoryView } from "./views/memory.ts";
import { SoundView } from "./views/sound.ts";
import { TablesView } from "./views/tables.ts";
import { TimeView } from "./views/time.ts";

/** Milliseconds between two looks while the game runs. */
const REFRESH = 250;
/** Timer interrupts that the game may take to its next picture; in a menu where nothing moves there is none. */
const LONGEST_STEP = 291;
const BACK_SECONDS = 5;
const FRAMES = 120;

export class Inspector implements Tools {
    readonly #presenter: Presenter;
    readonly #panel = element("inspector");
    readonly #mark = element("mark");
    readonly #memory = new MemoryView(this);
    /** The views, in the order of their buttons. A new one only has to be added here. */
    readonly #views: readonly View[] = [
        new GameView(this), new TablesView(this), this.#memory, new DrawingView(this), textsView(), eventsView(), new SoundView(this), new TimeView(this),
    ];
    readonly #places = new Map<View, HTMLElement>();
    readonly #tabs: readonly HTMLButtonElement[];
    readonly #body = make("div", { className: "view" });
    readonly #status = make("span", { className: "status" });
    readonly #pause: HTMLButtonElement;
    readonly #whilePaused: readonly HTMLButtonElement[];
    readonly #back: HTMLButtonElement;

    #game: Game | undefined;
    #view: View = this.#views[0]!;
    #paused = false;
    #muted: readonly number[] = [];
    #nextRefresh = 0;
    #lastFrame = 0;

    public report: Report | undefined;
    public mouse: { readonly x: number; readonly y: number } | undefined;
    public readonly frames: number[] = [];

    /** `game`: the one that runs, if any. */
    public constructor(presenter: Presenter, game: Game | undefined) {
        this.#presenter = presenter;
        const button = (text: string, title: string, onclick: () => void): HTMLButtonElement => make("button", { type: "button", title, onclick }, text);
        this.#pause = button("Pause", "The game stands still", () => this.#setPaused(!this.#paused));
        this.#whilePaused = [
            button("+1 picture", "On to the next new picture, at most one second", () => this.#game?.input.step(LONGEST_STEP, true)),
            button("+1 interrupt", "On to the next timer interrupt, 1/291 second", () => this.#game?.input.step(1)),
        ];
        this.#back = button(`Back ${BACK_SECONDS} s`, "The game goes back, and you can do something else from there", () => this.#game?.input.goBack(BACK_SECONDS));
        this.#tabs = this.#views.map((view) => button(view.title, "", () => this.#open(view)));
        this.#panel.append(
            make("div", { className: "buttons" }, this.#pause, ...this.#whilePaused, this.#back, this.#status),
            make("div", { className: "buttons tabs" }, ...this.#tabs), this.#body);
        addEventListener("mousemove", ({ target, clientX, clientY }) => {
            if (this.isOpen && !this.#panel.contains(target as Node)) { // in the panel it stays where it was on the picture
                this.mouse = this.#presenter.pixelAt(clientX, clientY) ?? this.mouse;
            }
        });
        this.#setPaused(false);
        this.attach(game);
        this.toggle();
    }

    public get isOpen(): boolean {
        return !this.#panel.hidden;
    }
    public get paused(): boolean {
        return this.#paused;
    }

    /** Opens or closes it. While it's closed the game runs as if it didn't exist. */
    public toggle(): void {
        this.#panel.hidden = !this.#panel.hidden;
        this.#game?.input.watch(this.isOpen);
        if (this.isOpen) {
            this.frames.length = 0;
            this.#lastFrame = performance.now();
            this.#open(this.#view);
        } else {
            this.#setPaused(false);
            this.#view.leave?.();
            this.#forget(-1);
            this.report = undefined;
        }
        this.#game?.sound.mute(this.isOpen ? this.#muted : []);
    }

    /** A new game has begun. */
    public attach(game: Game | undefined): void {
        this.#game = game;
        this.#setPaused(false);
        this.#forget(-1);
        this.report = undefined;
        if (game) {
            ram.attach(game.memory); // the page's `ds` and `g` from now on show this game
            game.input.watch(this.isOpen);
            game.sound.mute(this.isOpen ? this.#muted : []);
        }
    }

    #forget(after: number): void {
        for (const view of this.#views) {
            view.forget?.(after);
        }
    }

    /** News from the game. */
    public receive(report: Report): void {
        if (!this.isOpen) {
            return; // still on its way when the panel was closed
        }
        if (this.report && report.irq0 < this.report.irq0) {
            this.#forget(report.irq0); // the game has gone back
        }
        if (this.report?.dgroup !== report.dgroup) {
            ram.attachSegment(ds, report.dgroup);
        }
        this.report = report;
        for (const view of this.#views) {
            view.receive?.(report);
        }
        if (this.#paused) {
            this.#nextRefresh = 0; // show every step at once
        }
    }

    /** Call it once per frame of the browser. */
    public frame(now: number): void {
        if (!this.isOpen) {
            return;
        }
        this.frames.push(now - this.#lastFrame);
        this.frames.splice(0, this.frames.length - FRAMES);
        this.#lastFrame = now;
        if (now >= this.#nextRefresh) {
            this.#nextRefresh = now + REFRESH;
            this.#refresh();
        }
    }

    #refresh(): void {
        const { report } = this;
        this.#back.disabled = !report || report.canGoBack < 1;
        setText(this.#status, report ? `${seconds(report.irq0)} s, interrupt ${report.irq0}, read ${report.reads}` : "No game runs.");
        if (report) {
            this.#view.refresh();
        }
    }

    #open(view: View): void {
        if (view !== this.#view) {
            this.#view.leave?.();
        }
        this.#view = view;
        let place = this.#places.get(view);
        if (!place) {
            place = make("div");
            this.#places.set(view, place);
            view.build(place);
        }
        this.#body.replaceChildren(place);
        this.#tabs.forEach((tab, i) => (tab.ariaPressed = String(this.#views[i] === view)));
        this.#nextRefresh = 0;
    }

    /** main.ts looks at `paused` for the speed of the game. */
    #setPaused(paused: boolean): void {
        this.#paused = paused;
        this.#game?.input.step(0);
        setText(this.#pause, paused ? "Go on" : "Pause");
        for (const button of this.#whilePaused) {
            button.disabled = !paused;
        }
    }

    // ------------------------------------------------------------ for the views
    public mark(area: Area | undefined): void {
        this.#mark.hidden = !area;
        if (area) {
            const { left, top, width, height } = this.#presenter.place();
            const x = width / WIDTH, y = height / HEIGHT;
            Object.assign(this.#mark.style, {
                left: `${left + area.x * x}px`, top: `${top + area.y * y}px`, width: `${area.w * x}px`, height: `${area.h * y}px`,
            });
        }
    }

    public mute(channels: readonly number[]): void {
        this.#muted = channels;
        this.#game?.sound.mute(channels);
    }

    public showMemory(address: number): void {
        this.#open(this.#memory);
        this.#memory.show(address);
    }
}
