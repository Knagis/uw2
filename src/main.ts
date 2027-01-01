// The page: loads the game's files, starts the game in its Worker, and from then on, once per frame of the browser, shows its picture
// and passes on what the player does.
import type { SavedGame } from "./game/main_exe/live_game.ts";
import { type Picture, WIDTH } from "./game/shared/front_buffer.ts";
import type { GameEnd } from "./game/shared/messages.ts";
import { CdMusic, hasCdMusic } from "./audio/cd_music.ts";
import { CdPlayers } from "./audio/cd_players.ts";
import { FIRST_TRACK, TRACKS_USED } from "./audio/cd_songs.ts";
import { arrowsAmong, isArrow, isLetterArrow } from "./game/shared/arrows.ts";
import { thisBuild } from "./game/shared/build.ts";
import { readSaveFile, SAVE_FILE, withSettings } from "./game/shared/save_file.ts";
import { LooksHere } from "./game/shared/input_ring.ts";
import { SILENCE } from "./game/shared/music_now.ts";
import type { Inspector } from "./inspector/inspector.ts";
import { HeldArrows, HeldWay, isWay, looksWithShift, lookWord, type WayKeys } from "./shell/arrows.ts";
import { autoSaves, describeOwnSaves } from "./shell/auto_save.ts";
import { Awake } from "./shell/awake.ts";
import { Clouds } from "./shell/clouds.ts";
import { Cursor } from "./shell/cursor.ts";
import { loadGameFiles, type LoadedFile, withSaveFile, WrongFiles } from "./shell/files.ts";
import { Game } from "./shell/game.ts";
import { GamepadKeys } from "./shell/gamepad.ts";
import { ControlsScreen } from "./shell/controls_screen.ts";
import { askToPersist, FORGETS_SAVES, forgetsSaves } from "./shell/home_screen.ts";
import { isolate } from "./shell/isolation.ts";
import { describeKept, describePlace, isOurs, type KeptGame } from "./shell/kept_game.ts";
import { Keyboard, type Pressed } from "./shell/keyboard.ts";
import { isCommandKey, isDirection, isShortcut } from "./shell/keys.ts";
import { KINDS_OF_WAY, questionBefore, wayOf } from "./shell/kinds.ts";
import { keepLayout } from "./shell/layout.ts";
import { OpenPanels } from "./shell/open_panels.ts";
import { describeEnd, element, type Message, MessageBox } from "./shell/page.ts";
import { Panel } from "./shell/panel.ts";
import { HandOnPicture } from "./shell/pointer.ts";
import { CanvasPresenter, type Presenter } from "./shell/present.ts";
import { describeSaves } from "./shell/saves.ts";
import { newest, ServerSaves } from "./shell/server_saves.ts";
import { beepsAtStart, loadSettings, sameSettings, saveSettings, settingsAreKept, settingsOfFile } from "./shell/settings.ts";
import { speedNow } from "./shell/speeds.ts";
import { Downloads, isFirstTab } from "./shell/keeping.ts";
import { Store } from "./shell/store.ts";
import { TimingStrip } from "./shell/timing_strip.ts";

const ENTER = 0x1C0D, ESC = 0x011B, LEFT = 0x4B00, RIGHT = 0x4D00, UP = 0x4800, DOWN = 0x5000;
/** The keys that a message takes, besides Enter (keyboard.ts, ANSWERS). */
const ANSWERS: Readonly<Record<string, number>> = { Escape: ESC, ArrowLeft: LEFT, ArrowRight: RIGHT, ArrowUp: UP, ArrowDown: DOWN };

const canvas = element<HTMLCanvasElement>("screen");
const presenter: Presenter = new CanvasPresenter(canvas);
const cursor = new Cursor(canvas, element("pointer"));
keepLayout(element("stage"), (trimmed) => (presenter.trimmed = trimmed));
const clouds = new Clouds(element<HTMLCanvasElement>("clouds"));
/** The colours of the last picture. */
let palette = new Uint8Array(16 * 3);
/** The game's menus over the view at sea in that picture. */
let windows: Picture["windows"] = [];
const message = new MessageBox();
const settings = loadSettings();
const gamepad = new GamepadKeys();
const heldArrows = new HeldArrows();
const heldWay = new HeldWay();
/** KOUKAI2.DAT among them is always the newest. */
let files: readonly LoadedFile[] = [];
/** Undefined: nothing is kept, because the browser can't, or another tab does. */
let store: Store | undefined;
/** The server that keeps a copy of the saved games. Undefined: it doesn't, or another tab sends it. */
let server: ServerSaves | undefined;
let isSecondTab = false;
/** Then the saved games are lost when the page is closed, unless the player has downloaded them. */
const downloads = new Downloads();
let game: Game | undefined;
/** The message on the screen says that the game hangs. */
let hanging = false;
/** The message on the screen is a question to the player, and the game waits for the answer. */
let asking = false;
/** The moment before the last battle, for a player who loses it. */
let beforeBattle: KeptGame | undefined;
/** He has gone back to before a battle and is at sea: the time stands still until he presses a key. */
let waitsForKey = false;
/** Option `ending_skip`: the game that has asked "Skip the ending?", and whether the player has answered. */
let skipQuestion: SkipQuestion | undefined;
/** Gamepads can be seen from every window; only the one in use gets them. */
let focused = true;
let soundFailed = false;
/** The welcome screen is there: shows it again after the player has brought saved games along, and then Start leads to the title menu, where Load Game has them. */
let welcomeAgain: (() => void) | undefined;
const awake = new Awake(navigator.wakeLock);
/** The CD soundtrack. */
const cdPlayers = new CdPlayers("music/", TRACKS_USED);
const cd = new CdMusic((file) => cdPlayers.newPlayer(file), (why) => {
    console.error("the CD soundtrack can't be played:", why);
    cdIsThere = false;
    panel.showCd("failed");
    applySound();
});
/** The server has it. */
let cdIsThere = false;
/** When the browser showed its last picture, and how often it does on average, in milliseconds. */
let lastPicture = 0;
let pictureEvery = 1000 / 60;
const timings = new TimingStrip();
/** The diagnostics panel, once it has been opened. */
let inspector: Inspector | undefined;

const openPanels = new OpenPanels();
const controls = new ControlsScreen(() => settings.options, () => {
    setSpeed();
    hold();
});
const panel = new Panel(settings, {
    toggled: (open) => openPanels.keep("settings", open),
    changed: () => {
        saveSettings(settings);
        controls.refresh();
        showPicture();
        applySound();
    },
    switchAutoSave,
    changeDelays: (changed) => game?.setDelays(changed),
    saveFile,
    downloaded: (data) => downloads.has(data),
    importSaves,
});
const keyboard = new Keyboard({
    playing: () => game !== undefined && !message.isOpen && !controls.isOpen,
    press,
    directionChanged: hold,
    looksWith: (code) => settings.options.includes("look_around")
        && looksWithShift(code, game?.input.keysThatLook ?? LooksHere.none, settings.options.includes("more_shortcuts")),
    confirm: () => message.confirm(),
    answer: (code) => answerByKey(ANSWERS[code]!),
    toggleFullScreen,
    togglePanel: () => panel.toggle(true),
    toggleInspector,
    toggleTimings,
});
const hand = new HandOnPicture(canvas, presenter, {
    game: () => game?.input,
    playing: () => game !== undefined && !message.isOpen && !controls.isOpen,
    clicked: (click) => {
        standUntilKey(false);
        timings.key({ ...click, word: 0, repeat: false }, game!.input.sent + 1);
    },
    movedTo: (x, y) => cursor.moveTo(x, y),
});
timings.focus(document.hasFocus());
showPicture();
const openBefore = openPanels.last;
if (openBefore.has("settings")) {
    panel.toggle();
}
if (openBefore.has("timings")) {
    toggleTimings();
}
element("full-screen-button").onclick = toggleFullScreen;
element("full-screen-button").hidden = !document.fullscreenEnabled; // on iPhones only videos can fill the screen
// After a click beside the game, the keys go to the game again and not to what was clicked, except where one can write
document.addEventListener("click", (e) => {
    if (e.detail > 0 && !message.isOpen && !(e.target as Element).closest("select, input:not([type]), [type=search]")) { // 0: "clicked" with the keyboard
        setTimeout(() => (document.activeElement as HTMLElement | null)?.blur());
    }
});
document.addEventListener("visibilitychange", () => {
    setSpeed();
    if (document.hidden) {
        game?.input.askToKeep();
    }
    void (document.hidden ? game?.sound.suspend() : game?.sound.resume());
});
addEventListener("pagehide", () => store?.writeGame()); // too late to ask the Worker: it is the game of at most 2 seconds ago
// Where nothing is kept: the browser asks "Leave page?" before the saved games that haven't been downloaded are lost
addEventListener("beforeunload", (e) => {
    if (downloads.wouldLose(store !== undefined, saveFile())) {
        e.preventDefault();
        e.returnValue = true; // older browsers ask only with this
    }
});
// Browsers allow sound only after a click or a key. If the game was started with the gamepad, the first one comes later.
for (const type of ["keydown", "pointerup", "touchend"]) { // Safari counts a tap only from its touchend on
    addEventListener(type, startSound);
    addEventListener(type, () => awake.touched(performance.now()));
}
addEventListener("blur", () => {
    focused = false;
    timings.focus(false);
});
addEventListener("focus", () => {
    focused = true;
    timings.focus(true);
});
addEventListener("error", (e) => fail(e.error ?? e.message));
addEventListener("unhandledrejection", (e) => fail(e.reason));

void load().then(() => requestAnimationFrame(everyFrame));
if (new URLSearchParams(location.search).has("inspect")) {
    toggleInspector();
}
/** For the browser's console and for tests: `uw2.game().sound.stats()`. */
Object.assign(globalThis, { uw2: { game: () => game, windows: () => windows, cd: () => cd.playing } });

// ------------------------------------------------------------ start and end
async function load(): Promise<void> {
    message.show({ title: "Uncharted Waters 2", lines: ["Loading …"] });
    const problem = await isolate();
    if (problem) {
        message.show({ title: "The page can't start here", lines: problem });
        return;
    }
    try {
        store = await openStore();
        files = await loadGameFiles(await newestSaveFile(await keptSaveFile()));
        downloads.has(saveFile());
    } catch (e) {
        if (!(e instanceof WrongFiles)) {
            throw e;
        }
        console.error(e);
        message.show({
            title: "Some of the game's files are missing or wrong",
            lines: ["The port needs the files of the English DOS release in its folder game/.", ...e.problems],
        });
        return;
    }
    panel.showSaves(saveFile());
    if (store && !server && forgetsSaves()) {
        panel.showForgetting(FORGETS_SAVES);
    }
    applyAutoSave();
    void findCd();
    await welcome();
}

/**
 * Said once when the page starts, and in the settings, if the browser forbids this page its storage (cookies or site data blocked, some private windows): everything works, but only until
 * the page is closed.
 */
const NOTHING_KEPT = "This browser keeps nothing for this page, perhaps because cookies are blocked or the window is private. You can play and save as usual, but download your saved games "
    + "(Settings, F9) before you close the page.";

async function openStore(): Promise<Store | undefined> {
    isSecondTab = await isFirstTab() === false; // undefined: the browser has no locks for us, so it most likely keeps nothing either; IndexedDB will tell
    if (isSecondTab) {
        panel.showKeepingProblem("The game is open in another tab or window too. Only that one keeps what you play and save. To do it here, close it and load this page again.");
        return undefined;
    }
    try {
        const opened = await Store.open((e) => {
            console.error("not kept:", e);
            panel.showKeepingProblem("The browser could not write the last game that you saved or left. Is the disk full?");
        });
        if (!settingsAreKept()) {
            panel.showKeepingProblem("This browser doesn't keep the settings of this page: what you change in them holds until the page is closed. The saved games are kept.");
        }
        return opened;
    } catch (e) {
        console.warn("nothing is kept:", e);
        panel.showKeepingProblem(NOTHING_KEPT);
        return undefined;
    }
}

/** KOUKAI2.DAT as the browser has kept it. If it can't be read, nothing is kept from now on, or a save would overwrite the saved games that are there. */
async function keptSaveFile(): Promise<Uint8Array | undefined> {
    try {
        return await store?.saveFile();
    } catch (e) {
        console.warn("nothing is kept:", e);
        store = undefined;
        panel.showKeepingProblem(NOTHING_KEPT);
        return undefined;
    }
}

/**
 * The saved games that were saved last, the browser's own or those that the server has beside the game's files, e.g. after the player has played in DOSBox there. If nobody
 * can know, he chooses. From then on both have the same.
 */
async function newestSaveFile(own: Uint8Array | undefined): Promise<Uint8Array | undefined> {
    server = isSecondTab ? undefined : await ServerSaves.find((data) => {
        panel.showCopy(data !== undefined);
        if (data) {
            store?.keepSaveFileOnServer(data);
            downloads.has(data);
        }
    });
    const there = server?.file;
    const which = server ? newest(own, there, await store?.saveFileOnServer().catch(() => undefined)) : "the same";
    const isServers = which === "the server's" || (which === "nobody knows" && await choosesServers(own!, there!));
    if (isServers) {
        store?.keepSaveFile(there!);
    }
    const data = isServers ? there : own;
    if (data) {
        server?.send(data); // also if it has the same already: then it only says so
    }
    return data;
}

function choosesServers(own: Uint8Array, there: Uint8Array): Promise<boolean> {
    return new Promise((done) => ask((close) => {
        const choose = (servers: boolean) => (): void => {
            close();
            done(servers);
        };
        return {
            title: "Which saved games?",
            lines: [
                "The server and this browser have different ones.",
                `The server: ${describeSaves(there)}.`,
                `This browser: ${describeSaves(own)}.`,
                "The page goes on with those that you choose. If you take this browser's, the server's stay there as KOUKAI2.BAK.",
            ],
            button: { text: "The server's", click: choose(true) },
            otherButton: { text: "This browser's", click: choose(false) },
        };
    }));
}

/** A game that the browser has kept, if it can be read. */
async function keptGame(read: (from: Store) => Promise<KeptGame | undefined>): Promise<KeptGame | undefined> {
    try {
        return store && await read(store);
    } catch (e) {
        console.warn("not read:", e);
        return undefined;
    }
}

/** The logo from the intro. Undefined: it can't be drawn; then the name of the game takes its place. */
async function drawnLogo(): Promise<HTMLElement | undefined> {
    try {
        return (await import("./shell/logo.ts")).drawLogo(files);
    } catch (e) {
        console.warn("no logo:", e);
        return undefined;
    }
}

/**
 * The welcome screen, every time the page opens: the logo, and buttons that start the game with everything that the port offers, as the original was, or as the switches below are, one for each kind
 * of option. Each of them goes on with the game that the player has left, if there is one. The first two may ask something before. The screen is needed also because browsers allow sound only after a click
 * or a key.
 */
async function welcome(): Promise<void> {
    const [content, later, switches] = [document.createElement("p"), document.createElement("small"), panel.kindSwitches()];
    content.textContent = "How do you want to play?";
    later.textContent = "You can change all of it later in Settings (F9).";
    content.append(later);
    const logo = await drawnLogo();
    let kept = await keptGame((from) => from.lastGame());
    const before = kept && isOurs(kept) && kept.game.snapshot.from === "battle" ? await keptGame((from) => from.beforeBattle()) : undefined;
    let way = wayOf(settings, !settings.begun && !kept);
    const play = (): void => {
        settings.begun = true;
        saveSettings(settings);
        if (!kept || !isOurs(kept)) {
            start();
        } else if (kept.lost) {
            startBeforeBattle(kept);
        } else {
            start(kept.game);
            beforeBattle = before && isOurs(before) ? before : undefined;
        }
    };
    const startWith = (text: string, start: keyof typeof KINDS_OF_WAY): Message["button"] & object => ({
        text,
        click: () => {
            const question = questionBefore(start, settings);
            const answer = (click: () => void) => (): void => {
                settings.askedBalance ||= start === "modern";
                click();
            };
            const begin = (): void => {
                panel.setKinds(KINDS_OF_WAY[start]);
                play();
            };
            if (!question) {
                begin();
                return;
            }
            message.show({
                title: text, lines: [question.text],
                button: { text: "Yes", click: answer(begin) },
                otherButton: {
                    text: "No",
                    click: answer(() => {
                        panel.setKinds(question.instead);
                        show(true);
                    }),
                },
                escape: () => show(isCustom),
            });
        },
    });
    const [modern, original] = [startWith("Start modern", "modern"), startWith("Start original", "original")];
    let isCustom = false;
    const show = (custom: boolean): void => {
        isCustom = custom;
        message.show({
            title: "Uncharted Waters 2", logo, content,
            lines: [
                ...["not-kept", "forgets"].map((id) => element(id)).filter((note) => !note.hidden).map((note) => note.textContent),
                ...(kept ? [[describeKept(kept), ...(!isOurs(kept) ? [CANNOT_GO_ON] : kept.lost ? [FOR_ANOTHER] : [GOES_ON, FOR_ANOTHER])].join(" ")] : []),
            ],
            ...(way === "original" ? { button: original, otherButton: modern, otherFirst: true } : { button: modern, otherButton: original }),
            thirdButton: { text: "Custom", click: () => show(!custom) },
            ...(custom && { more: { content: switches, button: { text: "Start", click: play } } }),
        });
    };
    show(way === "custom");
    welcomeAgain = () => {
        kept = undefined;
        if (settings.begun) {
            way = wayOf(settings, false); // his settings may have come with the file
        }
        show(way === "custom");
    };
}

/** What the welcome screen says about the game that the player has left. */
const GOES_ON = "The game will automatically continue.", FOR_ANOTHER = "Choose Options, End Game to start a new one.";
const CANNOT_GO_ON = "The game will not automatically continue as this webpage has been updated since. Load the saved game instead.";

/** `from`: a kept game to go on with. */
function start(from?: SavedGame): void {
    game?.stop();
    cd.follow(SILENCE);
    hanging = asking = false;
    standUntilKey(false);
    beforeBattle = undefined;
    message.hide();
    const started: Game = new Game(files, {
        ended: (end) => {
            if (game === started) { // else it was stopped in the meantime
                whenEnded(started, end);
            }
        },
        keep: (now, place) => {
            if (game === started && !waitsForKey) { // else he is where store.keepLost has him
                store?.keepGame(now, place);
            }
        },
        saved: (data) => {
            if (game === started) {
                useSaves(data);
            }
        },
        battleBegan: (before, place) => {
            if (game === started) {
                beforeBattle = { port: thisBuild(), time: Date.now(), place, game: before };
                store?.keepBeforeBattle(beforeBattle);
            }
        },
        battleLost: () => {
            if (game === started && beforeBattle) {
                offerToGoBack(beforeBattle);
            }
        },
        over: () => {
            if (game === started) {
                store?.forgetGame();
            }
        },
        beep: () => {
            if (beepsAtStart(settings)) {
                started.sound.beep();
            }
        },
        music: (now) => {
            if (game === started) {
                cd.follow(now);
            }
        },
        report: (report) => {
            if (game === started) {
                inspector?.receive(report);
            }
        },
    }, settings.mouse, from);
    game = started;
    welcomeAgain = undefined;
    started.sendOptions(settings.options); // before any key: one may skip the intro (intro_one_key)
    applySound();
    startSound();
    inspector?.attach(started);
}

function whenEnded(which: Game, end: GameEnd): void {
    show(which); // its last picture
    cd.follow(SILENCE);
    if (end.why === "not ported" && end.canGoBack) {
        message.show({
            ...describeEnd(end),
            button: { text: "Go back", click: () => goBack(which) },
            otherButton: { text: "Start again", click: start },
        });
        return;
    }
    which.stop();
    game = undefined;
    ended(end);
}

/** Out of what isn't ported: the hero stands in front of the door again, or the menu was never opened; or he sails where he was a moment ago. */
function goBack(to: Game): void {
    message.hide();
    to.goBack();
}

/** The battle is lost, the original has said so, and the game would go on with the title menu. */
function offerToGoBack(before: KeptGame): void {
    store?.keepLost(before); // if he closes the page now, it offers the same again
    asking = true;
    const isAtSea = before.place.port === undefined;
    message.show({
        title: "You have lost the battle",
        lines: [`You can go back to a moment before it: ${describePlace(before.place)}.${isAtSea ? " There the time stands still until you press a key or click." : ""}`],
        button: { text: "Go back to before the battle", click: () => startBeforeBattle(before) },
        otherButton: {
            text: "Title menu",
            click: () => {
                asking = false;
                store?.forgetGame();
                message.hide();
            },
        },
    });
}

function startBeforeBattle(before: KeptGame): void {
    start(before.game);
    standUntilKey(before.place.port === undefined);
}

function standUntilKey(stands: boolean): void {
    waitsForKey = stands;
    element("hint").hidden = !stands;
}

/** The music of the CD or of the game, and how loud everything is, as the player has set it. */
function applySound(): void {
    cd.setOn(cdIsThere && settings.cd);
    cd.setVolume(settings.music ** 2); // as Sound.setVolume
    game?.sound.setVolume(cd.isOn ? 0 : settings.music, settings.effects); // the game plays its music all the same: the CD follows it
    panel.showMusic(cd.isOn);
}

async function findCd(): Promise<void> {
    cdIsThere = await hasCdMusic(`music/${FIRST_TRACK}`);
    if (cdIsThere) {
        panel.showCd("yes");
        applySound();
    }
}

/** Once there is sound, this does nothing. If it doesn't work, the game goes on without it. */
function startSound(): void {
    if (cd.isOn) {
        cdPlayers.touched();
        cd.wake();
    }
    const current = game;
    if (!current || soundFailed) {
        return;
    }
    current.sound.start().catch((e: unknown) => {
        if (current === game) {
            soundFailed = true;
            console.error("no sound:", e);
            panel.showSoundProblem();
        }
    });
}

function ended(end: GameEnd): void {
    if (end.why === "error") {
        const { session } = end;
        console.error(`${end.stack || end.message}\n${session?.continued ? "After a kept game had gone on" : "To play it again"}: ${JSON.stringify(session)}`);
    }
    if (end.why === "other build" || end.why === "not loaded") {
        const { title, lines } = describeEnd(end);
        message.show({ title, lines: [...lines, ...whatStays(end.why === "other build")], button: { text: "Load the page again", click: () => location.reload() } });
        return;
    }
    message.show({ ...describeEnd(end), button: { text: "Start again", click: start } });
}

/** For a player who loads the page again: what he keeps, and what a new build of the port gives up (isOurs). `isNew`: the server surely has one. */
function whatStays(isNew: boolean): string[] {
    if (store) {
        return [
            `Your saved games in ${SAVE_FILE} stay, the automatic ones in slots 9 and 10 too.`,
            isNew
                ? "The game that you are playing belongs to the old version, and so does the one from before a lost battle: the new version can't go on with them."
                : "If there is a new version, it can't go on with the game that you are playing, nor with the one from before a lost battle.",
        ];
    }
    return downloads.wouldLose(false, saveFile())
        ? [`This browser keeps nothing for the page: download ${SAVE_FILE} in the settings first, or what you have saved since it was loaded is lost.`]
        : [];
}

/** A fault in the page itself. */
function fail(error: unknown): void {
    game?.stop();
    game = undefined;
    cd.follow(SILENCE);
    const { message: text, stack = "" } = error instanceof Error ? error : new Error(String(error));
    message.show({
        ...describeEnd({ why: "error", message: text, stack, session: undefined }),
        button: { text: "Load the page again", click: () => location.reload() },
    });
}

// ------------------------------------------------------------ the saved games
function saveFile(): Uint8Array | undefined {
    return files.find(([name]) => name === SAVE_FILE)?.[1];
}

function useSaves(data: Uint8Array): void {
    files = withSaveFile(files, data);
    if (store && !server) {
        askToPersist();
    }
    store?.keepSaveFile(data);
    server?.send(data);
    panel.showSaves(data);
}

interface SkipQuestion {
    readonly game: Game;
    answered: boolean;
}

/**
 * Option `ending_skip`: in an ending the game has taken Esc or the right button, and asks. It stands still until the answer is there; Esc again is No. Asked once
 * until the game has the answer.
 */
function askToSkipEnding(running: Game): void {
    const asks = running.input.asksToSkipEnding;
    if (skipQuestion?.game === running) {
        if (!asks && skipQuestion.answered) {
            skipQuestion = undefined;
        }
        return;
    }
    if (!asks) {
        return;
    }
    const question: SkipQuestion = { game: running, answered: false };
    skipQuestion = question;
    ask((close) => {
        const answer = (skip: boolean) => (): void => {
            if (running.input.send({ skip })) { // else there is no room: he may try again
                question.answered = true;
                close();
            }
        };
        return {
            title: "Skip the ending?",
            lines: ["Yes leads to the title menu at once. No goes on with the ending where it stands."],
            button: { text: "No", click: answer(false) },
            otherButton: { text: "Yes", click: answer(true) },
            otherFirst: true,
            escape: answer(false),
        };
    });
}

/** Shows a question while the game stands still. After its button has called `close`, what was on the screen before is there again. */
function ask(question: (close: () => void) => Message): void {
    const before = message.current;
    asking = true;
    message.show(question(() => {
        asking = false;
        before ? message.show(before) : message.hide();
    }));
}

/** The running game has its own copy of the file and would write it again, so it has to end. */
function importSaves(fileName: string, data: Uint8Array): void {
    if (files.length === 0 || asking) {
        return; // the page isn't ready
    }
    const saves = readSaveFile(data), now = saveFile();
    if (typeof saves === "string") {
        ask((close) => ({
            title: "These are no saved games", lines: [`The file ${fileName} ${saves}.`, "It must be a KOUKAI2.DAT of the English DOS release."], button: { text: "OK", click: close },
        }));
        return;
    }
    const losesSaves = now && readSaveFile(now).length > 0, own = describeOwnSaves(data), brought = settingsOfFile(data);
    const switchesOff = own !== undefined && settings.options.includes("auto_save") && brought?.autoSave === undefined; // else he has chosen it for this file
    ask((close) => ({
        title: "Play with these saved games?",
        lines: [
            `${fileName}: ${describeSaves(data)}.`,
            ...(losesSaves ? [`What is there now will be gone: ${describeSaves(now)}. Download it first if you want to keep it.`] : []),
            ...(brought && !sameSettings(brought, settings) ? ["The settings and controls that are in the file replace yours."] : []),
            ...(switchesOff ? [`"Save automatically" is switched off then, because it would overwrite your own saved games in slots 9 and 10 (${own}). You can switch it on again in the settings.`] : []),
            game ? "The game starts again. To go on with a saved game, choose Load Game." : "To go on with a saved game, choose Load Game after the start.",
        ],
        button: {
            text: "Yes",
            click: () => {
                const plain = withSettings(data, undefined);
                useSaves(plain);
                downloads.has(plain); // his own file
                if (brought) {
                    panel.takeOver(brought);
                }
                if (switchesOff) {
                    settings.autoSave = undefined; // it was for the other file
                }
                applyAutoSave();
                if (game) {
                    start();
                } else {
                    close();
                    welcomeAgain?.();
                }
            },
        },
        otherButton: { text: "No", click: close },
    }));
}

/** Automatic saves are on or off now, as the player has chosen or as his saved games allow. */
function applyAutoSave(): void {
    panel.setOption("auto_save", autoSaves(settings, saveFile()));
}

/** The player has switched the automatic saves. Before they overwrite a saved game of his own, the page asks. */
function switchAutoSave(on: boolean): void {
    const choose = (): void => {
        settings.autoSave = on;
        applyAutoSave();
    };
    const own = on ? describeOwnSaves(saveFile()) : undefined;
    if (files.length === 0 || (own && asking)) {
        panel.setOption("auto_save", !on); // the page isn't ready: the switch goes back
    } else if (!own) {
        choose();
    } else {
        ask((close) => ({
            title: "Overwrite your own saved games?",
            lines: [`Automatic saves go to slots 9 and 10, where you have saved yourself: ${own}. That will be overwritten when you set sail. To keep it, say No, load it and save it in another slot.`],
            button: {
                text: "Yes",
                click: () => {
                    choose();
                    close();
                },
            },
            otherButton: {
                text: "No",
                click: () => {
                    applyAutoSave();
                    close();
                },
            },
        }));
    }
}

// ------------------------------------------------------------ keys
function press(pressed: Pressed): void {
    if (!game) {
        return;
    }
    const { word: key, repeat } = pressed;
    if (waitsForKey && repeat) {
        return; // still the one that has pressed the button
    }
    standUntilKey(false);
    if (!repeat) {
        hand.keyPressed(settings.options.includes("keys_ignore_pointer"));
    }
    if (repeat && isCommandKey(key) && settings.options.includes("menu_keys")) {
        return; // held, it would open and close the menu again and again
    }
    // Held, these two mean nothing new where the hero walks. Elsewhere, e.g. in lists and names, they come again as usual
    const ways = wayKeys();
    const ignorable = (settings.walkOn && isWay(key, ways)) || (ways.letters && isShortcut(key));
    const arrows = !repeat && (isArrow(key) || (ways.letters && isLetterArrow(key))) ? arrowsAmong(keyboard.held, ways.letters) || gamepad.arrows : undefined;
    if (arrows !== undefined) {
        heldArrows.told(arrows);
    }
    if (game.input.send({ key, ...(repeat && ignorable && { repeat }), ...(arrows !== undefined && { arrows }) })) {
        timings.key(pressed, game.input.sent);
    }
}

/** Which keys walk and steer, by the options. */
const wayKeys = (): WayKeys => ({ diagonals: settings.options.includes("town_diagonals"), letters: settings.options.includes("more_shortcuts") });

/** Esc or an arrow for the message on the screen: its answer to Esc, the button on that side, or the switch above or below. False: it has nothing for that key. */
function answerByKey(key: number): boolean {
    if (key === ESC) {
        return message.escape();
    }
    if (key === UP || key === DOWN) {
        return message.step(key === UP ? -1 : 1);
    }
    message.choose(key === LEFT ? -1 : 1);
    return message.isOpen;
}

/**
 * A key of the keyboard that is held for a shorter time is a tap: its press is a step, and the hero doesn't walk on; without this even a short press
 * sometimes moved him two steps. The game looks for the held direction when a step is done, at 1x after 143 ms, at 2x and 4x sooner; so a tap that lasted longer than that was a second step. Held longer, he walks on
 * at the next step after this time. The gamepad is as before.
 */
const WALK_ON_AFTER_MS = 180;

/** Tells the game which direction the player holds now. */
function hold(): void {
    const playing = game !== undefined && !message.isOpen && !controls.isOpen;
    const now = performance.now(), ways = wayKeys();
    const { direction, stick, fromKeys } = heldWay.of(playing ? keyboard.held : [], gamepad, ways, now);
    const pressed = keyboard.pressedAt((word) => isWay(word, ways));
    const walks = playing && !(fromKeys && pressed !== undefined && now - pressed < WALK_ON_AFTER_MS);
    game?.input.hold(settings.walkOn && walks ? direction : 0, stick);
    timings.hold(walks ? direction : 0);
}

/** Of two arrows that were held, one is left now, or the stick of the gamepad has turned: at sea that is another heading. */
function tellArrows(now: number): void {
    const { letters } = wayKeys();
    const arrows = arrowsAmong(keyboard.held, letters) || gamepad.arrows;
    const arrow = heldArrows.changed(arrows, now);
    const key = arrow && (keyboard.held.findLast((word) => arrowsAmong([word], letters) === arrowsAmong([arrow])) ?? arrow); // W stays W: the game decides what it means
    if (key !== undefined && game && !message.isOpen && settings.options.includes("arrow_keys_steer")) {
        game.input.send({ key, repeat: true, arrows });
    }
}

// ------------------------------------------------------------ once per frame
function everyFrame(now: number): void {
    const started = performance.now();
    if (now > lastPicture && now - lastPicture < 50) { // else something has held it up
        pictureEvery += (now - lastPicture - pictureEvery) / 16;
    }
    lastPicture = now;
    const keys = gamepad.poll(focused ? navigator.getGamepads() : [], now, game?.input.isTypingName === true);
    if (keys.length > 0 || gamepad.startPressed) {
        controls.gamepadUsed();
        awake.touched(now);
    }
    if (gamepad.startPressed && !message.isOpen) {
        controls.toggle();
    }
    if (message.isOpen) { // the game gets nothing meanwhile, as from the keyboard
        const pressed = keys.find(({ key, repeat }) => !repeat && [ENTER, ...Object.values(ANSWERS)].includes(key));
        if (pressed?.key === ENTER) {
            message.confirm();
        } else if (pressed) {
            answerByKey(pressed.key);
        }
    } else if (controls.isOpen) { // B closes it, and the game gets nothing
        if (keys.some(({ key, repeat }) => key === ESC && !repeat)) {
            controls.toggle(false);
        }
    } else {
        for (const { key, repeat } of keys) {
            press({ word: key, repeat, at: started, heard: started });
        }
    }
    hold();
    tellArrows(now);
    game?.input.lookAround(game && !message.isOpen && !controls.isOpen && settings.options.includes("look_around") ? lookWord(keyboard.lookArrows, gamepad.look) : 0);
    if (game) {
        askToSkipEnding(game);
        setSpeed();
        game.sendOptions(settings.options);
        game.input.showPointer(settings.pointerInPicture);
        show(game);
        if (game.input.speed > 0) {
            game.input.pictureNow(pictureEvery);
        }
        checkLife(game, now);
    }
    presenter.fit();
    cd.frame(now);
    awake.frame(now, game !== undefined && !document.hidden);
    panel.showDelays(game?.delays);
    clouds.frame(now, game?.input, () => presenter.place(), { palette, windows }, settings);
    hand.frame(now, game?.screen.fingerHolds ?? 0, game?.screen.pointer.hotSpot ?? 0);
    cursor.show(now, message.isOpen || controls.isOpen ? undefined : game?.screen.pointer, palette, presenter.place().width / WIDTH, { resting: hand.isResting, over: hand.isOver });
    inspector?.frame(now);
    timings.frame(game, now, performance.now() - started);
    requestAnimationFrame(everyFrame); // at the end: after a fault in here there is no next one
}

function show(from: Game): void {
    const picture = from.screen.take();
    if (picture) {
        presenter.show(picture);
        palette = picture.palette.slice();
        windows = picture.windows;
    }
}

/** While nobody can see the page, the game stands still. While it sails, it runs at the Sailing speed. */
function setSpeed(): void {
    const stands = document.hidden || asking || waitsForKey || inspector?.paused === true || controls.isOpen;
    const speed = speedNow(settings, { stands, fastForward: keyboard.fastForward || gamepad.fastForward, sailing: game?.input.isSailing === true });
    cd.setSpeed(game ? speed : 0);
    if (game && game.input.speed !== speed) {
        game.input.setSpeed(speed);
    }
}

/** A game that never asks for a key or the time again can't end by itself. */
function checkLife(running: Game, now: number): void {
    const hangs = running.hangs(now);
    if (hangs === hanging) {
        return;
    }
    hanging = hangs;
    if (hangs) {
        console.error("The game gives no sign of life.");
        message.show({
            title: "The game has stopped answering",
            lines: ["Most likely this is a fault in the port."],
            button: { text: "Start again", click: start },
        });
    } else {
        message.hide();
    }
}

/** With the filter that the player has chosen. */
function showPicture(): void {
    presenter.filter = settings.filter;
    element("no-filter").hidden = presenter.filterWorks;
}

function toggleTimings(): void {
    timings.toggle();
    openPanels.keep("timings", timings.isOpen);
}

/** The diagnostics panel is loaded when it is opened for the first time. */
function toggleInspector(): void {
    if (inspector) {
        inspector.toggle();
        return;
    }
    import("./inspector/inspector.ts").then((loaded) => {
        inspector ??= new loaded.Inspector(presenter, game);
    }).catch((e: unknown) => console.warn("the diagnostics panel can't be loaded; load the page again:", e));
}

function toggleFullScreen(): void {
    const change = document.fullscreenElement ? document.exitFullscreen() : enterFullScreen();
    change.catch((e: unknown) => console.warn("full screen:", e)); // the browser can refuse it
}

async function enterFullScreen(): Promise<void> {
    await document.documentElement.requestFullscreen();
    // Esc is a key of the game. Chromium lets us have it: there, only holding it leaves the full screen.
    const { keyboard: lockable } = navigator as Navigator & { readonly keyboard?: { lock?(keys: readonly string[]): Promise<void> } };
    await lockable?.lock?.(["Escape"]);
}
