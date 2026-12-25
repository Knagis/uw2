// Runs the unit tests, each file in a process of its own that can't hang for ever.
//   npm test                           all
//   npm test -- test/shell.test.ts     only these; also with the options of `node --test`, e.g. --test-name-pattern=...
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const PORT = resolve(import.meta.dirname, ".."), START = resolve(import.meta.dirname, "bot/start");
/** What the trading bot begins with, and so do many tests. All of it is made from the original's files, each from those before it; that takes half a minute. */
const MADE = [["KOUKAI2.DAT", "make_start.ts"], ["sea.bin.gz", "world.ts"], ["ways.json.gz", "trader/ways.ts"]] as const;

if (!existsSync(resolve(PORT, "game/MAIN.EXE"))) {
    console.error("The tests need the files of the original game: npm run original");
    process.exit(1);
}
for (const [file, script] of MADE) {
    if (!existsSync(resolve(START, file))) {
        const { status } = spawnSync(process.execPath, [resolve(import.meta.dirname, "bot", script)], { cwd: PORT, stdio: "inherit" });
        if (status !== 0) {
            process.exit(status ?? 1);
        }
    }
}

const args = process.argv.slice(2);
const files = args.some((arg) => !arg.startsWith("--")) ? [] : ["test/**/*.test.ts"];
const runner = spawn(process.execPath, ["--import", "./test/time_limit.ts", "--test", ...args, ...files], { stdio: "inherit" });
runner.on("close", (code) => process.exit(code ?? 1));
