// Which track of the CD soundtrack plays for which song of the game. The album has long arrangements, no recordings of the game's 22 songs. For some songs it has the same tune; the others have a
// track that goes well there, or none: then it is silent, because the game's own music between the tracks would sound out of place.
import type { SongId } from "../game/machine/fmdrv/sounds.ts";

export interface CdTrack {
    /** In the folder music/ on the server (scripts/music.ts). */
    readonly file: string;
    /** How loud the whole track is, in LUFS (ITU-R BS.1770). Measured. */
    readonly loudness: number;
}

export interface CdSong extends CdTrack {
    /** It goes on where it stopped the last time. In a port the player often enters a building after half a minute, and would else always hear the same beginning. */
    readonly goesOn: boolean;
}

/** How loud the game's own songs are on average; they are between -35 and -28. The tracks are made as loud as that, so that they go with the effects. */
const GAME_LOUDNESS = -31;
/** What the track's samples have to be multiplied by. */
export const levelOf = ({ loudness }: CdTrack): number => 10 ** ((GAME_LOUDNESS - loudness) / 20);

const track = (n: number, loudness: number): CdTrack => ({ file: `${String(n).padStart(2, "0")}.mp3`, loudness });
const OPENING = track(1, -13.4), ECHOES_OF_THE_MIDDLE_AGE = track(2, -14.3), OLIVE_WIND = track(3, -18.2), SOUTHERN_TWILIGHT = track(4, -15.6), WIND_AHEAD = track(6, -13.8),
    CAPRICE_FOR_LUTE = track(7, -21.9), CATALINA = track(8, -16.7), THE_MAHOUT = track(9, -15.4), MOSLEM_DANCE = track(10, -16), EMPTY_EYES = track(11, -16.8), LAND_OF_LUXURY = track(12, -17.3),
    MAST_IN_THE_MIST = track(13, -20.6), THE_CHASE = track(14, -13.4), INTERLUDE = track(15, -23.2), FIDDLERS_GREEN = track(16, -16.8), CLOSE_TO_HOME = track(17, -16.8), OVERTURE = track(18, -21.3);

const goesOn = (which: CdTrack): CdSong => ({ ...which, goesOn: true });
const fromStart = (which: CdTrack): CdSong => ({ ...which, goesOn: false });

/** Undefined: silent. Where the game plays each song: SONGS (fmdrv/sounds.ts). */
export const CD_SONGS: Readonly<Record<SongId, CdSong | undefined>> = {
    // the intro, the title menu, the endings
    21: fromStart(WIND_AHEAD),
    18: fromStart(OVERTURE),
    19: fromStart(CLOSE_TO_HOME),
    22: fromStart(CLOSE_TO_HOME),
    // the heroes at sea
    2: goesOn(CAPRICE_FOR_LUTE),
    3: goesOn(CATALINA),
    4: goesOn(ECHOES_OF_THE_MIDDLE_AGE),
    5: goesOn(SOUTHERN_TWILIGHT),
    6: goesOn(OLIVE_WIND),
    7: goesOn(OLIVE_WIND),
    // ports and buildings
    11: goesOn(MAST_IN_THE_MIST),
    9: goesOn(EMPTY_EYES),
    8: goesOn(MOSLEM_DANCE),
    10: goesOn(THE_MAHOUT),
    1: goesOn(LAND_OF_LUXURY),
    13: undefined,
    20: goesOn(FIDDLERS_GREEN),
    16: goesOn(INTERLUDE),
    // battles
    14: fromStart(THE_CHASE),
    12: undefined,
    15: fromStart(OPENING),
    17: undefined,
};

/** So many different tracks are played. */
export const TRACKS_USED = new Set(Object.values(CD_SONGS).map((song) => song?.file).filter((file) => file !== undefined)).size;

/** The page asks the server for this one to find out whether it has the CD soundtrack. */
export const FIRST_TRACK = WIND_AHEAD.file;
