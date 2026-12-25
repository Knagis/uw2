import assert from "node:assert/strict";
import { test } from "node:test";
import { FIX_GROUPS, opt, OPTION_TEXTS, type OptionId } from "../src/game/main_exe/options.ts";

test("every fix has one place in the settings", () => {
    const shown = FIX_GROUPS.flatMap(({ main, small }) => [...main, ...small]);
    const fixes = (Object.keys(opt) as OptionId[]).filter((id) => OPTION_TEXTS[id].kind === undefined);
    assert.deepEqual(shown.toSorted(), fixes.toSorted());
});
