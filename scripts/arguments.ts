// What a script may be started with. Whatever it doesn't know stops it before it does anything: a typing mistake, or a --help that it hasn't got, must not start the real thing.
import { relative } from "node:path";

/** The ones that aren't known. `flags`: such as "--try", or "--of=" for one with a value. `words`: how many others there may be, such as the name of a file or a number below 0. */
export function unknownArguments(args: readonly string[], flags: readonly string[], words = 0): string[] {
    const isFlag = (arg: string): boolean => flags.some((flag) => (flag.endsWith("=") ? arg.startsWith(flag) && arg.length > flag.length : arg === flag));
    let left = words;
    return args.filter((arg) => !isFlag(arg) && (/^-(-|[a-z])/i.test(arg) || left-- <= 0));
}

/** What npm itself always passes on in this way, and `--silent`. */
const NPMS_OWN = ["user_agent", "noproxy", "userconfig", "local_prefix", "prefix", "npm_version", "cache", "node_gyp", "globalconfig", "init_module", "global_prefix", "loglevel"];

/**
 * npm keeps the flags that stand before its own `--` and only puts them into the environment, so that `npm run checkpoint --try` would make a real one. Returns those that the script knows; with `isStrict`
 * all that npm doesn't always put there, so also typing mistakes, but settings in .npmrc, too.
 */
export function keptByNpm(env: Readonly<Record<string, string | undefined>>, flags: readonly string[], isStrict = false): string[] {
    const known = flags.map((flag) => flag.replace(/^--|=$/g, "").replaceAll("-", "_"));
    const names = Object.keys(env).filter((name) => name.startsWith("npm_config_")).map((name) => name.slice("npm_config_".length));
    return names.filter((name) => (isStrict ? !NPMS_OWN.includes(name) : known.includes(name))).map((name) => `--${name.replaceAll("_", "-")}`);
}

/** Ends the script if it was started with anything else. `isStrict`: see keptByNpm. */
export function onlyArguments(flags: readonly string[], words = 0, isStrict = false): void {
    const [, script = "", ...args] = process.argv, unknown = unknownArguments(args, flags, words), kept = keptByNpm(process.env, flags, isStrict);
    if (unknown.length > 0) {
        const known = flags.length > 0 ? ` It knows ${flags.map((flag) => (flag.endsWith("=") ? `${flag}<...>` : flag)).join(", ")}.` : words > 0 ? "" : " It takes no arguments.";
        console.error(`Nothing was done, because this isn't known: ${unknown.join(" ")}.${known} How to start it: see the top of ${relative(process.cwd(), script)}`);
        process.exit(1);
    }
    if (kept.length > 0) {
        console.error(`Nothing was done, because npm kept this for itself: ${kept.join(" ")}. The script gets only what stands behind another --, as in npm run ${process.env.npm_lifecycle_event ?? "..."} -- ${kept.join(" ")}`);
        process.exit(1);
    }
}
