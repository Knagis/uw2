// The Worker's side of the diagnostics panel (src/inspector/): listens to everything that the game reports about itself, and sends it to the
// page with every picture. While the panel is closed nobody listens, and all this costs one look at the shared memory per picture.
import { type Address, type DrawOp, gfxContext, setGfxTrace } from "../machine/gfx_trace.ts";
import { assets, type Source } from "../machine/assets.ts";
import type { AudioEvent } from "../machine/audio.ts";
import { CLOCKS_PER_IRQ0, CLOCKS_PER_SECOND } from "../machine/clock.ts";
import { songId, voiceId } from "../machine/fmdrv/sounds.ts";
import type { DriverState } from "../machine/fmdrv/state.ts";
import { type GameEvent, setGameListener } from "../machine/game_events.ts";
import type { LiveHost } from "../machine/live_host.ts";
import { ds } from "../machine/mem.ts";
import { type Focus, setFocusChanged } from "../machine/menu_trace.ts";
import { setTextShown, type TextShown } from "../machine/text_trace.ts";
import { dac } from "../machine/vga.ts";
import type { LiveGame, LiveSnapshot } from "../main_exe/live_game.ts";
import { opt, type OptionId } from "../main_exe/options.ts";
import type { Saves } from "../main_exe/snapshot.ts";
import type { AudioLink } from "../shared/audio_link.ts";
import type { InputRing } from "../shared/input_ring.ts";
import type { Drawn, Report, Stamped } from "../shared/report.ts";

const IRQ0_PER_SECOND = CLOCKS_PER_SECOND / CLOCKS_PER_IRQ0;
/** The game can go back this many seconds, with a snapshot for each. One has less than 2 MB. */
const SNAPSHOTS = 30;
const OPTIONS = Object.keys(opt) as OptionId[];

/** Ends what the game is doing, so that it can go on from this earlier moment (LiveGame.goBack). */
export class GoBack extends Error {
    public readonly to: LiveSnapshot;

    public constructor(to: LiveSnapshot) {
        super("the game goes back");
        this.to = to;
    }
}

export interface Inspectable {
    readonly ring: InputRing;
    readonly live: LiveHost;
    readonly game: LiveGame;
    readonly driver: Pick<Saves<DriverState>, "save">;
    readonly audio: AudioLink;
}

/** How many bytes the pixels of this operation have in memory. */
function sourceSize(op: DrawOp): number {
    switch (op.kind) {
        case "blit":
            return (op.w >> 3) * (op.doubled ? op.h >> 1 : op.h) * { planar: 4, planar3: 3, mono: 1 }[op.format];
        case "tile":
            return op.size === 8 ? 0x20 : 0x80;
        case "maskedSprite":
            return (op.w >> 1) * op.h;
        default:
            return 1;
    }
}

function sourceOf(op: DrawOp): Source | undefined {
    if (op.kind === "pictureDecode") {
        return op.picture && { asset: op.picture, from: 0, modified: false };
    }
    if ("ours" in op && op.ours) {
        return undefined; // the pixels aren't those at `source`
    }
    const address: Address | undefined = "source" in op ? op.source : undefined;
    return address && (assets.find(address.seg, address.off, sourceSize(op)) ?? assets.find(address.seg, address.off));
}

export class Inspected {
    readonly #from: Inspectable;
    readonly #send: (report: Report) => void;
    #watched = false;

    #drawn: Stamped<Drawn>[] = [];
    #texts: Stamped<TextShown>[] = [];
    #events: Stamped<GameEvent>[] = [];
    #sounds: Stamped<AudioEvent>[] = [];
    #focus: Focus | undefined;
    /** The oldest first. */
    #snapshots: LiveSnapshot[] = [];

    public constructor(from: Inspectable, send: (report: Report) => void) {
        this.#from = from;
        this.#send = send;
    }

    /** Call it with every picture. Throws GoBack if the panel asks for that. */
    public look(): void {
        const { watched } = this.#from.ring;
        if (watched !== this.#watched) {
            this.#watched = watched;
            this.#listen(watched);
        }
        if (watched) {
            this.#keepSnapshot();
            this.#send(this.#report());
            this.#goBack();
        }
    }

    #listen(on: boolean): void {
        const stamp = <T>(list: () => Stamped<T>[]) => (what: T): void => void list().push({ at: this.#from.live.irq0, what });
        let text: TextShown | undefined;
        const shown = stamp(() => this.#texts), draw = stamp(() => this.#drawn);
        setTextShown(on ? (now) => shown(text = now) : undefined);
        setGfxTrace(on ? (op) => draw({
            op, source: sourceOf(op), context: gfxContext.current,
            text: op.kind === "glyph" && text?.text.includes(String.fromCharCode(op.code)) ? text : undefined,
        }) : undefined);
        setGameListener(on ? stamp(() => this.#events) : undefined);
        setFocusChanged(on ? (focus) => (this.#focus = focus) : undefined);
        this.#from.audio.onEvent = on ? (at, what) => this.#sounds.push({ at, what }) : undefined;
        this.#clear();
        this.#focus = undefined;
        this.#snapshots = [];
    }

    #clear(): void {
        this.#drawn = [];
        this.#texts = [];
        this.#events = [];
        this.#sounds = [];
    }

    #keepSnapshot(): void {
        const { last } = this.#from.game;
        const newest = this.#snapshots.at(-1);
        if (last && last.device.clock.irq0 - (newest?.device.clock.irq0 ?? -Infinity) >= IRQ0_PER_SECOND) {
            this.#snapshots.push(last);
            this.#snapshots.splice(0, this.#snapshots.length - SNAPSHOTS);
        }
    }

    #report(): Report {
        const { live } = this.#from;
        const driver = this.#from.driver.save();
        const oldest = this.#snapshots[0];
        const report: Report = {
            dgroup: ds.number, now: live.now, irq0: live.irq0, reads: live.reads, worked: live.awakeFor,
            canGoBack: oldest ? (live.irq0 - oldest.device.clock.irq0) / IRQ0_PER_SECOND : 0,
            options: OPTIONS.filter((id) => opt[id]), palette: dac.readCopy().subarray(0, 48),
            drawn: this.#drawn, texts: this.#texts, events: this.#events, sounds: this.#sounds,
            driver, song: songId(driver.bankSeg, driver.bankOff, driver.song),
            voices: driver.channels.map(({ voiceOff }) => voiceId(driver.bankSeg, driver.bankOff, voiceOff)),
            focus: this.#focus,
        };
        this.#clear();
        return report;
    }

    #goBack(): void {
        const seconds = this.#from.ring.takeBack();
        if (seconds === 0 || this.#snapshots.length === 0) {
            return;
        }
        const when = this.#from.live.irq0 - seconds * IRQ0_PER_SECOND;
        const index = Math.max(0, this.#snapshots.findLastIndex(({ device }) => device.clock.irq0 <= when));
        const to = this.#snapshots[index]!;
        this.#snapshots.splice(index + 1);
        this.#focus = undefined;
        throw new GoBack(to);
    }
}
