// Puts the CD soundtrack into music/, from your own copy as MP3 files: a folder, a zip file, or the address of a zip file. The game can be played without it.
//   npm run music -- <folder, zip file or address of a zip file>
//   npm run music                               only says whether music/ is complete
// There must be 18 MP3 files. Each is recognised by its name: the title of the track is in it, or it begins with the number of the track. If one can't be found, nothing is written.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { onlyArguments } from "./arguments.ts";
import { contentsOf } from "./original.ts";

export interface Track {
    /** What the file is called in music/: the number of the track. */
    readonly name: string;
    readonly title: string;
    /** What of the title has to be in a file's name, only its letters. */
    readonly letters: string;
}

export const TRACKS: readonly Track[] = [
    { name: "01.mp3", title: "Opening", letters: "opening" },
    { name: "02.mp3", title: "Echoes of the Middle Age", letters: "echoes" },
    { name: "03.mp3", title: "Olive Wind", letters: "olive" },
    { name: "04.mp3", title: "Southern Twilight ~ Dance on a Cape of Good Hope", letters: "twilight" },
    { name: "05.mp3", title: "Ending -Seven Seas-", letters: "ending" },
    { name: "06.mp3", title: "Wind Ahead", letters: "windahead" },
    { name: "07.mp3", title: "Caprice for Lute", letters: "caprice" },
    { name: "08.mp3", title: "Catalina", letters: "catalina" },
    { name: "09.mp3", title: "The Mahout", letters: "mahout" },
    { name: "10.mp3", title: "Moslem Dance", letters: "moslem" },
    { name: "11.mp3", title: "Empty Eyes", letters: "emptyeyes" },
    { name: "12.mp3", title: "Land of Luxury", letters: "luxury" },
    { name: "13.mp3", title: "Mast in the Mist", letters: "mastinthemist" },
    { name: "14.mp3", title: "The Chase", letters: "chase" },
    { name: "15.mp3", title: "Interlude", letters: "interlude" },
    { name: "16.mp3", title: "Fiddler's Green", letters: "fiddler" },
    { name: "17.mp3", title: "Close to Home", letters: "closetohome" },
    { name: "18.mp3", title: "Overture", letters: "overture" },
];

export interface Music {
    /** A sentence for each thing that is wrong. If there is one, nothing was written. */
    readonly problems: readonly string[];
    /** The names of the files, in the order of TRACKS. */
    readonly files: readonly string[];
}

const nameOf = (path: string): string => basename(path.replaceAll("\\", "/"));
/** On a Mac each file can have a second one beside it, with the same name after "._". */
const isMp3 = (name: string): boolean => name.toLowerCase().endsWith(".mp3") && !name.startsWith("._");

/** For each track the only one of these names that has its title; else the only one of the others that begins with its number. */
export function filesOfTracks(names: readonly string[]): (string | undefined)[] {
    const only = (found: readonly string[]): string | undefined => (found.length === 1 ? found[0] : undefined);
    const by_title = TRACKS.map(({ letters }) => only(names.filter((name) => name.toLowerCase().replaceAll(/[^a-z]/g, "").includes(letters))));
    const others = names.filter((name) => !by_title.includes(name));
    return by_title.map((name, i) => name ?? only(others.filter((other) => Number(/^\d+/.exec(other)?.[0]) === i + 1)));
}

/** Copies the tracks from there to `port`/music. */
export async function takeMusic(source: string, port: string): Promise<Music> {
    const sounds = (await contentsOf(source)).map((one) => ({ ...one, name: nameOf(one.path) })).filter(({ name }) => isMp3(name));
    if (sounds.length !== TRACKS.length) {
        return { problems: [`There are ${sounds.length} MP3 files, not ${TRACKS.length}.`], files: [] };
    }
    const names = sounds.map(({ name }) => name), files = filesOfTracks(names).filter((name) => name !== undefined);
    if (new Set(files).size < TRACKS.length) {
        const missing = filesOfTracks(names).flatMap((name, i) => (name === undefined ? [TRACKS[i]!.title] : [])), unknown = names.filter((name) => !files.includes(name));
        return { problems: [`No file for: ${missing.join(", ")}.`, `Files that could be any track: ${unknown.join(", ")}.`, "Give each file the title or the number of its track as its name."], files: [] };
    }
    mkdirSync(join(port, "music"), { recursive: true });
    TRACKS.forEach(({ name }, i) => writeFileSync(join(port, "music", name), sounds.find((one) => one.name === files[i])!.read()));
    return { problems: [], files };
}

/** The titles of the tracks that are missing in `port`/music. */
export const missingTracksIn = (port: string): string[] => TRACKS.filter(({ name }) => !existsSync(join(port, "music", name))).map(({ title }) => title);

async function main(source: string | undefined): Promise<void> {
    const port = resolve(import.meta.dirname, "..");
    if (source === undefined) {
        const missing = missingTracksIn(port);
        console.log(missing.length === 0 ? `All ${TRACKS.length} tracks are there.`
            : `Missing: ${missing.join(", ")}.\nGive your copy of the soundtrack: npm run music -- <folder, zip file or address of a zip file>`);
        process.exitCode = missing.length === 0 ? 0 : 1;
        return;
    }
    const { problems, files } = await takeMusic(source, port);
    if (problems.length > 0) {
        console.error(`Nothing was copied. ${problems.join("\n")}`);
        process.exitCode = 1;
        return;
    }
    console.log(`${TRACKS.length} tracks copied:\n${TRACKS.map(({ name, title }, i) => `  ${name}  ${title.padEnd(50)}${files[i]}`).join("\n")}`);
}

if (import.meta.main) {
    onlyArguments([], 1);
    await main(process.argv[2]).catch((e: unknown) => {
        console.error(e instanceof Error ? e.message : e);
        process.exitCode = 1;
    });
}
