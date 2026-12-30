// A script that is started with something that it doesn't know, such as --help or a typing mistake, must not do its work all the same: one of them makes the copy for others, some write files of the source.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { test } from "node:test";
import { keptByNpm, unknownArguments } from "../scripts/arguments.ts";

const PORT = resolve(import.meta.dirname, "..");

test("what isn't known: other flags, a flag without its value, and more words than there may be", () => {
    const flags = ["--try", "--of="];
    assert.deepEqual(unknownArguments([], flags), []);
    assert.deepEqual(unknownArguments(["--try", "--of=HEAD"], flags), []);
    assert.deepEqual(unknownArguments(["--help", "--trying", "--of", "--of=", "-h", "file"], flags), ["--help", "--trying", "--of", "--of=", "-h", "file"]);
    assert.deepEqual(unknownArguments(["one", "--try", "two", "three"], flags, 2), ["three"]);
    assert.deepEqual(unknownArguments(["-33,18,01-20", "--help", "a < b"], flags, Infinity), ["--help"]);
});

test("what npm keeps for itself, because no -- stands before it", () => {
    const flags = ["--try", "--of="], usual = { PATH: "/bin", npm_config_cache: "/home/x/.npm", npm_config_loglevel: "silent", npm_config_user_agent: "npm" };
    assert.deepEqual(keptByNpm(usual, flags, true), []);
    assert.deepEqual(keptByNpm({ ...usual, npm_config_try: "true", npm_config_of: "x" }, flags), ["--try", "--of"]);
    const others = { ...usual, npm_config_save_exact: "true", npm_config_tyr: "true" }; // one may stand in .npmrc
    assert.deepEqual(keptByNpm(others, flags), []);
    assert.deepEqual(keptByNpm(others, flags, true), ["--save-exact", "--tyr"]);

    const script = 'import { onlyArguments } from "./scripts/arguments.ts"; onlyArguments(["--check"]);'; // not one of ours, which would do its work if this went wrong
    const { status, stderr } = spawnSync(process.execPath, ["--input-type=module", "--eval", script], { cwd: PORT, encoding: "utf8", env: { ...process.env, npm_config_check: "true", npm_lifecycle_event: "gen" } });
    assert.equal(status, 1);
    assert.match(stderr, /npm kept this for itself: --check\. .* npm run gen -- --check\n$/);
});

/** These look for words, or say themselves what they don't know. */
const OTHERS = ["arguments.ts", "api.ts", "which-tests.ts", "unit-tests.ts", "bot/check.ts", "bot/trader/run.ts", "bot/trader/series.ts"];
test("every script that looks at its arguments or stands in package.json checks them", () => {
    const { scripts } = JSON.parse(readFileSync(resolve(PORT, "package.json"), "utf8")) as { readonly scripts: Readonly<Record<string, string>> };
    const named = Object.values(scripts).flatMap((command) => [...command.matchAll(/node scripts\/(\S+)/g)].map(([, name]) => name!));
    const all = globSync("**/*.ts", { cwd: resolve(PORT, "scripts") }).map((name) => name.replaceAll("\\", "/")).filter((name) => !OTHERS.includes(name));
    const unchecked = all.filter((name) => {
        const text = readFileSync(resolve(PORT, "scripts", name), "utf8");
        return (named.includes(name) || text.includes("process.argv")) && !text.includes("    onlyArguments([") && !text.includes("\nonlyArguments([");
    });
    assert.ok(all.length > 10);
    assert.deepEqual(unchecked, []);
});

test("a script says so and ends with an error, before it does anything", () => {
    const { status, stdout, stderr } = spawnSync(process.execPath, ["scripts/original.ts", "--help"], { cwd: PORT, encoding: "utf8" });
    assert.deepEqual([status, stdout], [1, ""]);
    assert.match(stderr, new RegExp(`^Nothing was done, because this isn't known: --help\\. How to start it: see the top of .*${basename("scripts/original.ts")}\\n$`));
});
