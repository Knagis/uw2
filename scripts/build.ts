// Runs webpack through its Node API, so webpack-cli is not needed. Node runs this .ts file directly (type stripping).
//   node scripts/build.ts                    production build into dist/, with the CD soundtrack in dist/music/ if music/ has it (npm run music): whoever can open the page can download it, too
//   node scripts/build.ts --watch            development build, rebuilt on every source change
//   node scripts/build.ts --watch --serve    the same, plus the server of scripts/serve.ts for this PC
//   ... --watch --serve --https              ... over https, also for other PCs
import { copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import webpack from "webpack";
import type { Stats } from "webpack";
import config from "../webpack.config.ts";
import { SAVE_FILE } from "../src/game/shared/save_file.ts";
import { GAME_FILES } from "../src/shell/manifest.ts";
import { onlyArguments } from "./arguments.ts";
import { missingTracksIn, TRACKS } from "./music.ts";
import { serve, serveEverywhere } from "./serve.ts";

onlyArguments(["--watch", "--serve", "--https"]);
const watch = process.argv.includes("--watch");
const compiler = webpack({ ...config, mode: watch ? "development" : "production" });

// The game's files are served as dist/game/*, so the page can fetch them without an import step. KOUKAI2.DAT is that of the release, without saved games: the one in game/ is the
// player's (saves.ts).
const [gameDir, release, target] = [join(import.meta.dirname, "../game"), join(import.meta.dirname, "../release"), join(compiler.outputPath, "game")];
rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
const missing = GAME_FILES.map(({ name }) => ({ name, from: join(name === SAVE_FILE ? release : gameDir, name) })).filter(({ name, from }) => {
    const isThere = existsSync(from);
    if (isThere) {
        copyFileSync(from, join(target, name));
    }
    return !isThere && name !== SAVE_FILE; // without it the game makes a new one
});
if (missing.length > 0) {
    console.warn(`${missing.length} of the game's files are missing in game/ (${missing[0]!.name} ...): npm run original`);
}

const port = join(import.meta.dirname, ".."), music = join(compiler.outputPath, "music"), missing_tracks = missingTracksIn(port);
rmSync(music, { recursive: true, force: true });
if (missing_tracks.length > 0 && missing_tracks.length < TRACKS.length) {
    console.warn(`The page gets no CD soundtrack, because these tracks are missing in music/: ${missing_tracks.join(", ")}: npm run music`);
}
if (!watch && missing_tracks.length === 0) { // the server of --serve takes them from music/
    mkdirSync(music, { recursive: true });
    for (const { name } of TRACKS) {
        copyFileSync(join(port, "music", name), join(music, name));
    }
}

function report(err: Error | null | undefined, stats: Stats | undefined): void {
    if (err || !stats) {
        console.error(err);
        process.exitCode = 1;
        return;
    }
    console.log(stats.toString({ preset: "normal", colors: process.stdout.isTTY }));
    if (stats.hasErrors()) {
        process.exitCode = 1;
    }
}

if (watch) {
    compiler.watch({}, report);
    if (process.argv.includes("--serve")) {
        await (process.argv.includes("--https") ? serveEverywhere : serve)(compiler.outputPath, { saves: gameDir, more: { music: join(port, "music") } }); // the CD soundtrack, if it is there
    }
} else {
    compiler.run((err, stats) => {
        report(err, stats);
        compiler.close(() => {});
    });
}
