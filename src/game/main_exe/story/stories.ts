// When the stories come: the hero's own, and the one that all heroes share. Both have a table of places for each of their parts. At a place, e.g. a door, the game
// asks first whether there is something to tell (snr_match_...), and then lets it run (snr_run_...).
import { G, g } from "../../gen/globals.ts";
import { PORT_SUPPLY_FIRST, PORTS } from "../../gen/limits.ts";
import type { SnrState } from "../../gen/types.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { s16, u16, u32, u8 } from "../../x86/int.ts";
import { lmul } from "../../x86/longmath.ts";
import { how_job_ended, journal_job_agreed, journal_job_ended } from "../core/job_journal.ts";
import { opt } from "../options.ts";
import { pays_for_lost_goods } from "../port/lost_goods.ts";
import { pietro_waits } from "./gifts.ts";
import { chapter_end, snr_run } from "./operations.ts";
import { snr_fetch_word, snr_load_section, snr_read_byte, snr_sync_stream, STORY_HERE, STORY_OVER } from "./script.ts";

/** What can be in a table of places instead of a port and a building. */
const ANY_PORT = 0xA3, ANY_BUILDING = 0xFF, END_OF_TABLE = 0xFF;

const STORY_ON = 0x40; // g.options: the end of the hero's story switches it off

/** What the machine needs to know of a story. */
interface Story {
    readonly state: SnrState;
    readonly flags: u16;
    readonly vars: u16;
    readonly script: u16;
    readonly texts: u16;
    readonly stream: u32;
}
const shared_story = (): Story => ({
    state: g.snr_shared, flags: u16(G.snr_shared_flags), vars: u16(G.snr_shared_vars), script: g.snr_shared_dat_fd, texts: g.snr_shared_mes_fd, stream: g.snr_shared_stream,
});
const own_story = (): Story => ({
    state: g.snr_hero, flags: u16(G.snr_hero_flags), vars: u16(G.snr_hero_vars), script: g.snr_hero_dat_fd, texts: g.snr_hero_mes_fd, stream: g.snr_hero_stream,
});

/** Loads the part where the story is now, and looks for this place. `last_port`: "any port" doesn't mean what is above it. Returns 1 if the script begins there. */
function find_place({ state, flags, vars, script, texts, stream }: Story, port: u8, building: u8, last_port: u8): s16 {
    g.snr_stream = stream;
    g.snr_ip = 0;
    g.snr_section = state.section;
    g.snr_subsection = state.subsection;
    g.snr_flags_ptr = flags;
    g.snr_vars_ptr = vars;
    g.snr_dat_handle = script;
    g.snr_mes_handle = texts;
    snr_load_section();
    snr_sync_stream();
    for (;;) {
        const [at_port, at_building, begins] = [snr_read_byte(), snr_read_byte(), snr_fetch_word()];
        if (at_port === END_OF_TABLE) {
            return 0;
        }
        if ((at_port === port || (at_port === ANY_PORT && port <= last_port)) && (at_building === building || at_building === ANY_BUILDING)) {
            g.snr_ip = u16(g.snr_ip + begins);
            snr_sync_stream();
            return 1;
        }
    }
}

/** Option `january_jobs`: the month by which the seed of the stories is multiplied in January, in place of 0. December is 11. */
const JANUARY_COUNTED = 12;

/**
 * Runs the story where find_place has left it. Its random numbers depend on the date and on the hero's experience at sea (but not in January, which is month 0:
 * option `january_jobs` counts it as 12), so on the same day the same jobs are offered again.
 */
function run(state: SnrState, time: u8): s16 {
    state.set_vars(STORY_HERE, 0);
    const { sea_exp, sea_level } = g.hero;
    const { year, month, day } = g.date;
    const counted = opt.january_jobs && month === 0 ? JANUARY_COUNTED : month;
    g.snr_rng = u32((lmul(lmul(s16(sea_exp) + sea_level, counted), year) + time + day) << 8);
    const result = snr_run();
    state.section = g.snr_section;
    state.subsection = g.snr_subsection;
    return result;
}

// ------------------------------------------------------------ the story that all heroes share
/** `port`, `building`: or another occasion, see core.md section 5. Returns 1 if there is something to tell: call snr_run_shared. @addr 2DFF:5A95 */
export function snr_match_shared_route(port: u8, building: u8): s16 {
    g.snr_shared.set_vars(STORY_HERE, 0);
    g.snr_building = building;
    return find_place(shared_story(), port, building, u8(PORTS.count - 1));
}

/**
 * Tells it. When a job or a mission is over, the story is at its beginning again. Returns 0 if nothing else is to happen here now. Option `journal_jobs`: the journal says when the hero has
 * agreed to a job, and how it has ended. Option `transport_given_up`: see lost_goods.ts.
 * @addr 2DFF:5A04
 */
export function snr_run_shared(): s16 {
    const { section: chapter, subsection: part } = g.snr_shared;
    const result = run(g.snr_shared, 0);
    if (g.snr_shared.section !== chapter) {
        g.snr_shared.section = 0;
        g.snr_shared.subsection = 0;
        if (chapter !== 0) {
            gameEvent?.({ kind: "jobEnded", job: chapter });
            const ended = how_job_ended(chapter, part, chapter_end.at);
            journal_job_ended(chapter, ended);
            pays_for_lost_goods(chapter, part, ended);
        }
    } else if (g.snr_shared.subsection !== part) {
        journal_job_agreed(chapter, g.snr_shared.subsection);
    }
    g.snr_shared_stream = g.snr_stream;
    return result;
}

/** snr_match_shared_route and snr_run_shared. 1 if there is nothing to tell. @addr 2DFF:5B39 */
export function snr_dispatch_shared(port: u8, building: u8): s16 {
    return snr_match_shared_route(port, building) === 0 ? 1 : snr_run_shared();
}

// ------------------------------------------------------------ the hero's own story
/** Is it still going on? After its end the game can go on without it. */
export const is_own_story_on = (): boolean => g.snr_hero.section !== STORY_OVER && (g.options & STORY_ON) !== 0;

/** Like snr_match_shared_route. There is nothing to tell any more when the story is over. @addr 2DFF:5BD6 */
export function snr_match_protagonist_route(port: u8, building: u8): s16 {
    g.snr_hero.set_vars(STORY_HERE, 0);
    g.snr_building = building;
    if (!is_own_story_on()) {
        return 0;
    }
    return find_place(own_story(), port, building, u8(PORT_SUPPLY_FIRST - 1));
}

/** Tells it. Returns 0 if nothing else is to happen here now. Option `story_gifts`: see pietro_waits. @addr 2DFF:5B5A */
export function snr_run_protagonist(): s16 {
    if (pietro_waits()) {
        return 1;
    }
    const { section, subsection } = g.snr_hero;
    const result = run(g.snr_hero, g.date.tick);
    g.snr_hero_stream = g.snr_stream;
    if (g.snr_hero.section !== section || g.snr_hero.subsection !== subsection) {
        gameEvent?.({ kind: "storyAdvanced", hero: g.hero_id, chapter: g.snr_hero.section, part: g.snr_hero.subsection });
    }
    return result;
}

/** snr_match_protagonist_route and snr_run_protagonist. 1 if there is nothing to tell. @addr 2DFF:5C8C */
export function snr_dispatch_protagonist(port: u8, building: u8): s16 {
    return snr_match_protagonist_route(port, building) === 0 ? 1 : snr_run_protagonist();
}
