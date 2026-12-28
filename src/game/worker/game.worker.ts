// The game's thread. It builds the PC and runs the game, which never gives control back to the Worker's event loop: LiveHost sleeps
// inside the game's own reads. When the game has ended, the page throws this Worker away and makes a new one for the next game, so
// nothing has to be cleaned up. Only when the game has come to something that isn't ported, it can go back a little and play on here.
import { CLOCKS_PER_SECOND } from "../machine/clock.ts";
import { dos } from "../machine/dos.ts";
import { DosFatal, NotPorted, ProgramExit } from "../machine/exit.ts";
import { LiveHost } from "../machine/live_host.ts";
import { ram } from "../machine/mem.ts";
import { setLogosBegin } from "../machine/scene_trace.ts";
import { SteadyMusic } from "../machine/steady_music.ts";
import { dac, screen } from "../machine/vga.ts";
import { after_main, type Programs } from "../launcher.ts";
import { LiveGame } from "../main_exe/live_game.ts";
import { loadMainResources } from "../main_exe/load.ts";
import { bar_clicks, held_button } from "../main_exe/ui/picker.ts";
import { windows_now } from "../main_exe/ui/window.ts";
import { AudioLink } from "../shared/audio_link.ts";
import { thisBuild } from "../shared/build.ts";
import { FrontBuffer } from "../shared/front_buffer.ts";
import { InputRing } from "../shared/input_ring.ts";
import { MusicWatch } from "../shared/music_now.ts";
import { SAVE_FILE } from "../shared/save_file.ts";
import { Timings } from "../shared/timings.ts";
import type { FromWorker, GameEnd, GoBackMessage, Session, StartMessage } from "../shared/messages.ts";
import { BeforeBattle } from "./before_battle.ts";
import { GoBack, Inspected } from "./inspected.ts";
import { Keeper } from "./keeper.ts";
import { pointer_now, without_pointer } from "./page_pointer.ts";

(Error as { stackTraceLimit?: number }).stackTraceLimit = 100; // Chromium's is 10, too few to see where in the game a fault was

/** Plays on from the last place in the streets or at sea. */
let goBack: (() => GameEnd) | undefined;

/** The page gets it at once, although the Worker never comes back to its event loop. */
const send = (message: FromWorker): void => postMessage(message);

onmessage = ({ data }: MessageEvent<StartMessage | GoBackMessage>) => {
    if (data !== "go back" && data.build !== thisBuild()) { // before anything else: the rest of the message may mean something else here
        send({ otherBuild: thisBuild(), end: { why: "fatal", message: "The page has been updated meanwhile. Load it again (F5)" } });
        return;
    }
    send({ end: data === "go back" ? goBack!() : play(data) });
};

function play({ files, memory, input, screen: picture, timings, sound, mouse, from }: StartMessage): GameEnd {
    const front = new FrontBuffer(picture);
    const ring = new InputRing(input);
    const audio = new AudioLink(sound.port, sound.clock);
    const startTicks = ticksSinceMidnight(new Date());
    /** Shows the page the game's picture as it is now. Returns whether it is a new one. */
    const show = (): boolean => {
        front.point(pointer_now(ring.pointerInPicture));
        return front.publish(screen, dac, ring.pointerInPicture ? undefined : without_pointer, ring.sails === "covered" ? windows_now() : []);
    };
    let live: LiveHost | undefined;
    let game: LiveGame | undefined;
    const programs: Programs = { open: fileOf(files, "OPEN.EXE"), main: fileOf(files, "MAIN.EXE"), end: fileOf(files, "END.EXE") };
    const run = (go: () => never): GameEnd => {
        for (;;) {
            try {
                return go();
            } catch (e) {
                if (e instanceof GoBack) {
                    go = () => game!.goBack(e.to);
                    continue;
                }
                const next = e instanceof ProgramExit ? after_main(e, programs) : undefined;
                if (next) {
                    game?.forget();
                    go = next;
                    continue;
                }
                game ? show() : front.publish(screen, dac); // what the player should see last
                return endBy(e, game?.canGoBack ?? false, live && { startTicks, reads: live.reads, inputs: live.log, continued: from !== undefined, launched: from === undefined });
            }
        }
    };
    return run(() => {
        ram.attach(memory);
        dos.attach(files);
        dos.onSaved = (name, data) => {
            if (name === SAVE_FILE && !live!.playsAgain) { // else the page has had it already
                send({ saveFile: data });
            }
        };
        loadMainResources(programs.main);
        const driver = new SteadyMusic({
            write: (interrupts, register, value) => audio.write(interrupts, register, value),
            event: (interrupts, event) => {
                audio.event(interrupts, event);
                music.event(event);
            },
            restore: (interrupts, registers) => {
                audio.restore(interrupts, registers);
                music.restored();
            },
        }, () => (started.speed > 0 ? ring.speed / started.speed : 1));
        const music = new MusicWatch(() => driver.save());
        setLogosBegin(() => music.comes(21));
        const started: LiveHost = live = new LiveHost({
            sound: driver,
            input: ring,
            publish: (again) => {
                if (show()) {
                    ring.pictureShown();
                }
                if (held_button.is_on || bar_clicks.is_on) {
                    front.fingerHoldsHere();
                }
                if (!again) { // else the sound begins when the kept moment is reached, with all registers of the chip
                    audio.flush(started.irq0, started.speed, ring.speed);
                    const news = music.take();
                    if (news) {
                        send({ music: news });
                    }
                    keeper.look();
                    inspected.look();
                }
            },
            realTime: audio.realTime,
            startTicks,
            mouse,
            timings: new Timings(timings),
        });
        const playing: LiveGame = game = new LiveGame(live, driver);
        const keeper = new Keeper(ring, playing, (keep, place) => send({ keep, place }));
        const battles = new BeforeBattle(playing, { began: (beforeBattle, place) => send({ beforeBattle, place }), lost: () => send({ lost: true }), over: () => send({ over: true }) });
        playing.onResumable = (from) => {
            battles.look();
            if (from === "town") {
                front.fingerHoldsHere();
            }
        };
        const inspected = new Inspected({ ring, live: started, game: playing, driver, audio }, (report) => send({ report }));
        goBack = () => run(() => playing.goBack());
        if (from) {
            playing.continue(from);
        }
        playing.launch(programs, { beep: () => send({ beep: true }) });
    });
}

function endBy(e: unknown, canGoBack: boolean, session: Session | undefined): GameEnd {
    if (e instanceof ProgramExit) {
        return { why: "exit", code: e.code };
    }
    if (e instanceof DosFatal) {
        return { why: "fatal", message: e.message };
    }
    if (e instanceof NotPorted) {
        return { why: "not ported", message: e.message, canGoBack };
    }
    const error = e instanceof Error ? e : new Error(String(e));
    return { why: "error", message: error.message, stack: error.stack ?? "", session };
}

/** A file of the game. */
function fileOf(files: StartMessage["files"], name: string): Uint8Array {
    const file = files.find(([found]) => found === name);
    if (!file) {
        throw new Error(`the game's file ${name} is missing`);
    }
    return file[1];
}

/** What the BIOS clock shows at this time of day. */
function ticksSinceMidnight(now: Date): number {
    const seconds = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
    return Math.trunc(seconds * CLOCKS_PER_SECOND / 0x10000);
}
