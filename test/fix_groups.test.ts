import assert from "node:assert/strict";
import { test } from "node:test";
import { CONVENIENCE_GROUPS, FIX_GROUPS, opt, OPTION_TEXTS, type OptionId } from "../src/game/main_exe/options.ts";
import { kindOf } from "../src/shell/kinds.ts";

test("every fix has one place in the settings", () => {
    const shown = FIX_GROUPS.flatMap(({ main, small }) => [...main, ...small]);
    const fixes = (Object.keys(opt) as OptionId[]).filter((id) => OPTION_TEXTS[id].kind === undefined);
    assert.deepEqual(shown.toSorted(), fixes.toSorted());
});

test("every convenience has one place in the settings", () => {
    const conveniences = (Object.keys(opt) as OptionId[]).filter((id) => kindOf(id) === "conveniences");
    assert.deepEqual(CONVENIENCE_GROUPS.flatMap(({ options }) => options).toSorted(), conveniences.toSorted());
});
