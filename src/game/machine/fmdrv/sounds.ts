// The stable IDs of everything the game can play. Audio events use them, and replacement sounds will be looked up by them, so
// they never change. The numbers are those of D2.MML; OPEN.EXE and END.EXE bring copies of some songs and of all voices.
import { G } from "../../gen/globals.ts";
import { ram } from "../mem.ts";
import type { u16, u8 } from "../../x86/int.ts";

/** A song, 1..22: its number in D2.MML. */
export type SongId = keyof typeof SONGS;
/** A musical instrument, 0..40: its place in D2.MML. */
export type VoiceId = number;
/** A sound effect of MAIN.EXE. */
export type EffectId = keyof typeof EFFECTS;

/** The songs, and where the game plays them. `title` is what the fans' soundtrack lists call it (not checked). */
export const SONGS = {
    1: { title: "Land of Luxury", where: "ports in market regions 11 and 12" },
    2: { title: "João's theme", where: "at sea, hero 0" },
    3: { title: "Catalina's theme", where: "at sea, hero 1" },
    4: { title: "Otto's theme", where: "at sea, hero 2" },
    5: { title: "Ali's theme", where: "at sea, hero 5" },
    6: { title: "Pietro's theme", where: "at sea, hero 4" },
    7: { title: "Ernst's theme", where: "at sea, hero 3" },
    8: { title: "Moslem Dance", where: "ports in market regions 4 and 9" },
    9: { title: "Empty Eyes", where: "ports in market regions 3 and 5 to 8" },
    10: { title: "The Mahout", where: "ports in market region 10" },
    11: { title: "Mast in the Mist", where: "ports in market regions 0 to 2" },
    12: { title: "Victory in Naval Battle", where: "after a won battle, once" },
    13: { title: "Supply Port", where: "supply ports" },
    14: { title: "The Chase", where: "naval battle" },
    15: { title: "Capturing Enemies' Ships", where: "after a won battle, while taking ships" },
    16: { title: "Royal Palace", where: "palace" },
    17: { title: "Defeated", where: "after a lost battle, and at the end of the game" },
    18: { title: "Opening Menu", where: "title menu" },
    19: { title: "Duke", where: "ending, first part (END.EXE song 1)" },
    20: { title: "Fiddler's Green", where: "pub" },
    21: { title: "Opening", where: "intro (OPEN.EXE song 1)" },
    22: { title: "Close to Home", where: "ending, second part (END.EXE song 2)" },
} as const;

/** The sound effects: where MAIN.EXE keeps the voice (DS offset), the note it plays it with, and where that happens. */
export const EFFECTS = {
    duel_negated: { voice: G.fmvoice_duel_negated, note: 0x30, where: "duel, the strike does no damage" },
    duel_hit: { voice: G.fmvoice_duel_hit, note: 0x30, where: "duel, the strike does damage" },
    cannon: { voice: G.fmvoice_cannon, note: 0x24, where: "battle: a cannon fires, and the ball hits" },
    boarding: { voice: G.fmvoice_boarding, note: 0x30, where: "battle: boarding a ship" },
    discovery: { voice: G.fmvoice_discovery, note: 0x3C, where: "a discovery on land" },
    level_up: { voice: G.fmvoice_level_up, note: 0x3C, where: "a new level" },
    scream: { voice: G.fmvoice_scream, note: 0x30, where: "at sea, before something bad happens" },
    storm: { voice: G.fmvoice_storm, note: 0x30, where: "storm, until it ends" },
} as const;

export const VOICE_COUNT = 41;
const VOICE_SIZE = 22;
const SONG_ENTRY_SIZE = 10;

/**
 * The game's three song banks. Each is a table of songs, then the same 41 voices, then the tracks. The first word of the table
 * points to the first track, so it tells them apart.
 */
const BANKS: ReadonlyMap<u16, readonly SongId[]> = new Map([
    [0x462, Object.keys(SONGS).map(Number) as SongId[]], // D2.MML
    [0x390, [21]], // OPEN.EXE
    [0x39A, [19, 22]], // END.EXE
]);

const songsOf = (seg: u16, off: u16): readonly SongId[] | undefined => BANKS.get(ram.rd16(seg, off));

/** Song `n` (1 = first) of the bank at this address. */
export function songId(seg: u16, off: u16, n: u8): SongId | undefined {
    return songsOf(seg, off)?.[n - 1];
}

/** The voice at offset `voice` in the segment of this bank. */
export function voiceId(seg: u16, off: u16, voice: u16): VoiceId | undefined {
    const songs = songsOf(seg, off);
    if (!songs) {
        return undefined;
    }
    const at = voice - off - songs.length * SONG_ENTRY_SIZE;
    const id = at / VOICE_SIZE;
    return Number.isInteger(id) && id >= 0 && id < VOICE_COUNT ? id : undefined;
}

/** The effect whose voice is at this DS offset. */
export function effectId(voice: u16): EffectId | undefined {
    return (Object.keys(EFFECTS) as EffectId[]).find((id) => EFFECTS[id].voice === voice);
}
