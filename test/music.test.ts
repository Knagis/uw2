// npm run music: takes the tracks of the CD from a folder, by the names of their files, and only if all of them are there.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { filesOfTracks, missingTracksIn, takeMusic, TRACKS } from "../scripts/music.ts";

const WORK = mkdtempSync(join(tmpdir(), "uw2-music-"));
after(() => rmSync(WORK, { recursive: true }));

const TITLED = TRACKS.map(({ title }, i) => (title === "Overture" ? "Uncharted Waters Overture.mp3" : `Uncharted Waters ${String(i + 1).padStart(2, "0")} - ${title}.mp3`));

/** In each file is its own name. */
function folderWith(names: readonly string[]): string {
    const folder = mkdtempSync(join(WORK, "source-"));
    mkdirSync(join(folder, "CD"));
    for (const name of names) {
        writeFileSync(join(folder, name), name);
    }
    return folder;
}

test("the names of the files say which track they are: by the title, else by the number at the beginning", () => {
    assert.deepEqual(filesOfTracks(TITLED), TITLED);
    const others = TRACKS.map(({ title }) => `${title.toUpperCase().replaceAll(/[^A-Z]+/g, "_")}.MP3`);
    assert.deepEqual(filesOfTracks(others.toReversed()), others, "in any order, in capitals, without numbers");
    const numbers = TRACKS.map((_, i) => `${i + 1}.mp3`);
    assert.deepEqual(filesOfTracks(numbers.toReversed()), numbers);
    assert.deepEqual(filesOfTracks(TRACKS.map(({ name }) => name)), TRACKS.map(({ name }) => name), "what music/ itself has");
    const mixed = TITLED.with(9, "10 Muslim Dance.mp3").with(0, "18 - Opening.mp3").with(17, "01 - Overture.mp3");
    assert.deepEqual(filesOfTracks(mixed), mixed, "the title counts more than the number");
    assert.deepEqual(filesOfTracks(["Catalina.mp3", "Catalina 2.mp3", "x.mp3"]).filter((name) => name !== undefined), [], "two with the same title are none");
});

test("all tracks, whatever else is in the folder", async () => {
    const port = mkdtempSync(join(WORK, "port-")), names = TITLED.map((name, i) => (i % 2 ? `CD/${name}` : name));
    const { problems, files } = await takeMusic(folderWith([...names, "cover.jpg", "CD/._Uncharted Waters 02 - Echoes of the Middle Age.mp3"]), port);
    assert.deepEqual([problems, files], [[], TITLED]);
    assert.deepEqual(TRACKS.map(({ name }) => readFileSync(join(port, "music", name), "utf8")), names);
    assert.deepEqual(missingTracksIn(port), []);
    rmSync(join(port, "music", TRACKS[2]!.name));
    assert.deepEqual(missingTracksIn(port), ["Olive Wind"]);
});

test("if there are too few or too many, or one can't be recognised, nothing is written", async () => {
    const port = mkdtempSync(join(WORK, "port-"));
    const problems = async (names: readonly string[]): Promise<readonly string[]> => (await takeMusic(folderWith(names), port)).problems;
    assert.deepEqual(await problems(TITLED.slice(1)), ["There are 17 MP3 files, not 18."]);
    assert.deepEqual(await problems([...TITLED, "Bonus.mp3"]), ["There are 19 MP3 files, not 18."]);
    assert.deepEqual((await problems(TITLED.with(7, "Bonus.mp3"))).slice(0, 2), ["No file for: Catalina.", "Files that could be any track: Bonus.mp3."]);
    assert.equal(existsSync(join(port, "music")), false);
    assert.equal(missingTracksIn(port).length, TRACKS.length);
});
