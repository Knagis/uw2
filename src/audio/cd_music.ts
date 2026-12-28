// The CD soundtrack in place of the game's own music (cd_songs.ts). The sound driver goes on playing its song, only nobody hears it: it tells when a song begins, fades and ends (MusicNow), and here
// a track of the CD follows. Tracks always play at their normal speed, however fast the game runs, and they wait while the game stands still.
//
// Each track has a player of its own, which the browser gives the file bit by bit; when it stops, it keeps its place.
import { type MusicNow, SILENCE } from "../game/shared/music_now.ts";
import { CD_SONGS, type CdSong, levelOf } from "./cd_songs.ts";

/** What this needs of an HTMLAudioElement. */
export type CdPlayer = Pick<HTMLAudioElement, "play" | "pause" | "paused" | "ended" | "currentTime" | "loop" | "volume" | "error" | "onerror">;

/** In seconds: a track that goes on in its middle comes in softly ... */
const COMES_IN = 0.5;
/** ... and one whose song has come to its end in the game goes out like this, because the track is hardly ever at its own end then. */
const GOES_OUT = 2;
/** If the game stops a song at once, so does the track, only without a click. */
const STOPS = 0.05;
/** How much quieter a song is at the end of the driver's fade, in dB. The driver makes it quieter by the square of the time, so slowly at first. */
const FADES_BY = 48;
/** The time between two pictures counts as this many seconds at most: after a longer one the page has slept. */
const LONGEST_FRAME = 0.1;

/** play() is refused like this if the player hasn't clicked or pressed a key yet, or if pause() has followed at once. */
const NO_FAULTS = ["NotAllowedError", "AbortError"];

interface Playing {
    readonly player: CdPlayer;
    readonly song: CdSong;
    /** From 0 to 1 while it comes in. */
    in: number;
    /** It goes out: how many seconds of how many have passed. `withGame`: of the game's time, and the driver will tell when it is over. */
    out?: { passed: number; readonly seconds: number; readonly withGame: boolean };
}

export class CdMusic {
    readonly #players = new Map<string, CdPlayer>();
    readonly #newPlayer: (file: string) => CdPlayer;
    readonly #failed: (why: unknown) => void;
    #isOn = false;
    #volume = 1;
    /** The game's. 0: it stands still. */
    #speed = 0;
    #now = SILENCE;
    #playing: Playing | undefined;
    #lastFrame = 0;

    /** `newPlayer` gets the name of a file in music/. `failed`: a track can't be played; it has switched itself off then. */
    public constructor(newPlayer: (file: string) => CdPlayer, failed: (why: unknown) => void) {
        this.#newPlayer = newPlayer;
        this.#failed = failed;
    }

    /** Is the CD played, and not the game's own music? */
    public get isOn(): boolean {
        return this.#isOn;
    }

    /** What is played now, for tests and for the curious. */
    public get playing(): { readonly file: string; readonly at: number; readonly volume: number; readonly paused: boolean } | undefined {
        const now = this.#playing;
        return now && { file: now.song.file, at: now.player.currentTime, volume: now.player.volume, paused: now.player.paused };
    }

    /** Any time, also in the middle of a song. */
    public setOn(on: boolean): void {
        if (on !== this.#isOn) {
            this.#isOn = on;
            this.#begin();
        }
    }

    /** 0 = silent, 1 = the original's loudness; what the samples are multiplied by. */
    public setVolume(volume: number): void {
        this.#volume = volume;
        this.#setLevel();
    }

    /** How fast the game runs now. */
    public setSpeed(speed: number): void {
        const stood = this.#speed === 0;
        this.#speed = speed;
        if (speed === 0 && !stood) {
            this.#playing?.player.pause();
        } else if (speed !== 0 && stood) {
            this.wake();
        }
    }

    /** The game's music does this now. SILENCE: also when a game ends, and before the next one. */
    public follow(now: MusicNow): void {
        const before = this.#now;
        this.#now = now;
        if (now.begun !== before.begun) {
            this.#begin();
            return;
        }
        const playing = this.#playing;
        if (!playing) {
            return;
        }
        if (before.song !== undefined && now.song === undefined) {
            playing.out = { passed: 0, seconds: before.fades !== undefined ? 0 : before.repeats ? STOPS : GOES_OUT, withGame: false };
        } else {
            playing.player.loop = now.repeats;
            if (now.fades !== undefined && before.fades === undefined) {
                playing.out = { passed: 0, seconds: now.fades, withGame: true };
            }
        }
    }

    /** Browsers allow sound only after a click or a key, so call it with each of them. */
    public wake(): void {
        const player = this.#playing?.player;
        if (player?.paused && !player.ended && this.#speed !== 0) {
            this.#play(player);
        }
    }

    #play(player: CdPlayer): void {
        player.play().catch((e: unknown) => {
            if (!NO_FAULTS.includes((e as Partial<Error>).name ?? "")) {
                this.#fail(player.error ?? e);
            }
        });
    }

    /** Call it with every picture of the browser. `now`: milliseconds. */
    public frame(now: number): void {
        const seconds = Math.min((now - this.#lastFrame) / 1000, LONGEST_FRAME);
        this.#lastFrame = now;
        const playing = this.#playing;
        if (!playing || this.#speed === 0) {
            return;
        }
        const { out } = playing;
        playing.in = Math.min(playing.in + seconds / COMES_IN, 1);
        if (out) {
            out.passed += seconds * (out.withGame ? this.#speed : 1);
            if (out.passed >= out.seconds && !out.withGame) {
                this.#stop();
                return;
            }
        }
        this.#setLevel();
    }

    /** The track for the song that plays now, if there is one. */
    #begin(): void {
        const { song: id, repeats, fades } = this.#now;
        const song = this.#isOn && id !== undefined ? CD_SONGS[id] : undefined;
        const player = song && this.#playerOf(song.file);
        if (this.#playing?.player !== player) {
            this.#stop();
        }
        if (!song || !player) {
            return;
        }
        if (!song.goesOn || player.ended) {
            player.currentTime = 0;
        }
        player.loop = repeats;
        this.#playing = { player, song, in: player.currentTime > 0 ? 0 : 1, ...(fades !== undefined && { out: { passed: 0, seconds: fades, withGame: true } }) };
        this.#setLevel();
        if (this.#speed !== 0) {
            this.#play(player); // not wake(): for a moment the player may still say that it has ended
        }
    }

    #stop(): void {
        this.#playing?.player.pause();
        this.#playing = undefined;
    }

    #setLevel(): void {
        const playing = this.#playing;
        if (playing) {
            const { song, out } = playing, gone = out ? Math.min(out.passed / Math.max(out.seconds, STOPS), 1) : 0;
            const level = gone === 1 ? 0 : playing.in * 10 ** (-FADES_BY * gone ** 2 / 20);
            playing.player.volume = Math.min(this.#volume * levelOf(song) * level, 1);
        }
    }

    #playerOf(file: string): CdPlayer {
        const known = this.#players.get(file);
        if (known) {
            return known;
        }
        const player = this.#newPlayer(file);
        player.onerror = () => this.#fail(player.error);
        this.#players.set(file, player);
        return player;
    }

    #fail(why: unknown): void {
        if (this.#isOn) {
            this.setOn(false);
            this.#failed(why);
        }
    }
}

/** Has the server the CD soundtrack? `get`: as fetch. */
export async function hasCdMusic(url: string, get: (url: string, how: { method: "HEAD" }) => Promise<Pick<Response, "ok" | "headers">> = fetch): Promise<boolean> {
    try {
        const { ok, headers } = await get(url, { method: "HEAD" });
        return ok && !(headers.get("Content-Type") ?? "").startsWith("text/"); // some servers answer with a page where there is no file
    } catch {
        return false;
    }
}
