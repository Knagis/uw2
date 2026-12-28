// Option `job_person_exists` (decomp repo, docs/port/more_fixes.md): the Bank and the Guild send the hero only to people who exist. A captain without a face of his own whom he has beaten doesn't any more, but his
// record has a port.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import type { PersonId, PortId } from "../src/game/gen/ids.ts";
import { ID_NONE, PERSONS } from "../src/game/gen/limits.ts";
import { host } from "../src/game/machine/host.ts";
import { ds } from "../src/game/machine/mem.ts";
import { fleet_captain_loses_fleet } from "../src/game/main_exe/battle/ending.ts";
import { Post } from "../src/game/main_exe/core/crew.ts";
import { snr_open_files } from "../src/game/main_exe/core/files.ts";
import { newgame_init } from "../src/game/main_exe/core/newgame.ts";
import { fleet_ptr, person_ptr } from "../src/game/main_exe/core/tables.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { guild_royal_clue } from "../src/game/main_exe/port/guild.ts";
import { does_exist } from "../src/game/main_exe/port/job_people.ts";
import { Job, job } from "../src/game/main_exe/port/job.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { snr_dispatch_shared } from "../src/game/main_exe/story/stories.ts";
import { startGame } from "./game-state.ts";
import { Player } from "./typist.ts";

const VENICE: PortId = 13, FIRST: PersonId = 79, EUROPEAN = 42, ENTER = 0x1C0D;
const OPTIONS: readonly OptionId[] = ["job_person_exists"];
const PEOPLE: readonly PersonId[] = Array.from({ length: PERSONS.count - FIRST }, (_, i) => FIRST + i);
const HAS_NO_FACE = 0xC000; // person_t.portrait: put together from parts

beforeEach(() => {
    startGame();
    g.options &= ~1; // no animations
    g.hero_id = 0;
    newgame_init();
    snr_open_files();
});
afterEach(() => OPTIONS.forEach((option) => setOption(option, false)));

/** The hero has beaten every captain without a face of his own who could be asked for, except these. Returns who that was. */
function beats_captains(except: readonly PersonId[] = []): readonly PersonId[] {
    const beaten = PEOPLE.filter((id) => (person_ptr(id).portrait & HAS_NO_FACE) !== 0 && !except.includes(id));
    for (const id of beaten) {
        const fleet = person_ptr(id).fleet === ID_NONE ? 62 : person_ptr(id).fleet;
        Object.assign(person_ptr(id), { fleet, post: Post.commodore });
        fleet_ptr(fleet).admiral = id;
        fleet_captain_loses_fleet(id);
    }
    return beaten;
}
/** The debtors whom the Bank names, with these seeds. */
function debtors(overseas: number): readonly PersonId[] {
    const before = ds.readCopy(0, 0xC000);
    return Array.from({ length: 150 }, (_, n) => {
        ds.write(0, before);
        [g.snr_shared.section, g.snr_shared.subsection] = [Job.debt, 0];
        g.set_snr_shared_vars(6, Job.debt);
        g.set_snr_shared_vars(23, overseas);
        Object.assign(g.date, { year: 21 + (n % 5), month: 1 + (n % 11), day: n % 30 });
        g.cur_port = VENICE;
        host.attach(new Player(Array<number>(12).fill(ENTER)));
        snr_dispatch_shared(VENICE, Building.bank);
        assert.equal(g.snr_shared.subsection, 1);
        return job.target as PersonId;
    });
}
/** Whom the Guild names for a treasure. */
function informants(): readonly PersonId[] {
    [g.snr_shared.section, g.snr_shared.subsection] = [Job.treasure, 2];
    g.set_snr_shared_vars(6, Job.treasure);
    g.set_snr_shared_vars(18, 95);
    return Array.from({ length: 150 }, (_, n) => {
        g.rand_state = 7919 * n + 1;
        g.cur_port = VENICE;
        g.set_snr_shared_vars(23, n % 2);
        [job.port, job.target] = [VENICE, ID_NONE];
        host.attach(new Player([ENTER, ENTER]));
        guild_royal_clue();
        return job.target as PersonId;
    });
}

for (const [who, name] of [["the Bank's debtor", () => debtors(0)], ["the Guild's informant", informants]] as const) {
    test(`${who} can be somebody whom the hero has beaten; with the option he can't`, () => {
        const beaten = beats_captains();
        assert.ok(beaten.length > 10 && beaten.every((id) => !does_exist(id) && person_ptr(id).port < EUROPEAN));
        assert.ok(name().some((id) => beaten.includes(id)));
        setOption("job_person_exists", true);
        const now = name();
        assert.ok(now.every(does_exist) && new Set(now).size > 8);
    });
}
test("nothing changes for a hero who hasn't beaten anybody", () => {
    const before = [debtors(0), debtors(1), informants()];
    assert.ok(before.flat().every(does_exist));
    setOption("job_person_exists", true);
    assert.deepEqual([debtors(0), debtors(1), informants()], before);
});
test("if nobody is left who exists, they still name somebody", () => {
    beats_captains();
    for (const id of PEOPLE) {
        if (does_exist(id)) {
            person_ptr(id).port = ID_NONE; // e.g. in the hero's service
        }
    }
    setOption("job_person_exists", true);
    assert.ok(debtors(0).every((id) => !does_exist(id)));
});
