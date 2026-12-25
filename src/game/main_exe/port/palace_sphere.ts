// Meet Ruler > Sphere of Influence: the ports that belong to the ruler's nation in each part of the world, and how much the nation gets out of them
// (port.md section 7).
import { G, g } from "../../gen/globals.ts";
import type { PortId } from "../../gen/ids.ts";
import { PORT_SUPPLY_FIRST } from "../../gen/limits.ts";
import { text_put_space, text_puts, text_set_pos } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { gfxContext } from "../../machine/gfx_trace.ts";
import { speakers } from "../../machine/speakers.ts";
import { mul16, s16, u16, u8, udiv16 } from "../../x86/int.ts";
import { fill_list } from "../core/lists.ts";
import { text_print_message } from "../core/messages.ts";
import { port_economy_ptr, port_ptr } from "../core/tables.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { choose_from_list, List } from "../ui/list.ts";
import { CANCELLED } from "../ui/picker.ts";
import { ui_ruler_say } from "../ui/talk.ts";
import { ui_draw_parchment } from "./building.ts";
import { CONTROLLER, port_nation } from "./controller.ts";
import { palace_ruler_welcome, ruler_says } from "./palace.ts";

/** Parts of the world: port_economy_t.region. */
const Region = { europe: 0, new_world: 1, west_africa: 2, east_africa: 3, middle_east: 4, india: 5, southeast_asia: 6, far_east: 7 } as const;
const REGIONS = 8;
const REGION_NAMES = 465; // message: "Europe"; the others follow
const region_name = (region: u8): u16 => u16(REGION_NAMES + region);

const ROWS = 7, ROW_H = 16, FIRST_ROW = 10; // of the table

/** The ports that belong to the nation of this palace. Supply ports don't count. */
function ports_of_nation(): PortId[] {
    const nation = port_nation();
    const ports: PortId[] = [];
    for (let port: PortId = 0; port < PORT_SUPPLY_FIRST; port++) {
        if ((port_ptr(port).flags & CONTROLLER) === nation) {
            ports.push(port);
        }
    }
    return ports;
}

/** The king's sentence goes on: what `write` writes is said by him, too. */
function ruler_goes_on(write: () => void): void {
    gfxContext.during({ speaker: speakers.ruler }, write);
    ui_wait_key_caret();
}

/** The player chooses a part of the world. Returns its number, or CANCELLED. @addr 1E5F:C16E */
export function palace_sphere_choose_region(): u8 {
    return u8(choose_from_list(List.region, fill_list(Array(REGIONS).keys())) ?? CANCELLED);
}

/**
 * Shows the nation's ports in this part of the world, seven at a time: support, Industry, Economy. Returns 0 if there are none; the ruler says so.
 * @addr 1E5F:C19D
 */
export function palace_sphere_region_table(region: u8): s16 {
    g.text_left = 14;
    g.text_right = 55;
    const nation = port_nation();
    const ports = ports_of_nation().filter((port) => port_economy_ptr(port).region === region);
    let row = 0;
    for (const port of ports) {
        const economy = port_economy_ptr(port);
        if (row === 0) {
            ui_draw_parchment();
            text_set_pos(32, 144);
            text_print_message(475);
        }
        text_set_pos(15, s16((row + FIRST_ROW) * ROW_H));
        text_printf(G.fmt_sphere_port, port_ptr(port).name, economy.support(nation), economy.industry, economy.commerce);
        row++;
        if (row === ROWS && port !== PORT_SUPPLY_FIRST - 1) {
            ui_wait_key_caret();
            row = 0;
        }
    }
    if (ports.length > 0) {
        return 1;
    }
    ui_draw_parchment();
    ui_ruler_say(455);
    ruler_goes_on(() => {
        text_puts(G.str_sphere_space);
        text_print_message(region_name(region));
        text_puts(G.str_sphere_end);
    });
    return 0;
}

/** The ruler tells the rating of this part of the world. @addr 1E5F:C2C3 */
export function palace_report_region_value(region: u8, rating: u16): void {
    ui_ruler_say(457);
    ruler_goes_on(() => {
        text_print_message(region_name(region));
        text_printf(G.fmt_sphere_rating, rating);
    });
}

/**
 * The ruler tells how much the nation gets out of this part of the world: the Economy of its ports there (twice for those that it took while they were
 * small), divided by a number for each part. But its ships only go where its ports have an Industry of 300 together; for East Africa also in West Africa
 * or the Middle East, and for India and everything behind it in each part from the Middle East on. Otherwise nobody has been there recently.
 * @addr 1E5F:C2F8
 */
export function palace_calc_region_income(region: u8): void {
    const SMALL_THEN = 8; // port_t.flags
    const [industry, economy]: [u16[], u16[]] = [Array<u16>(REGIONS).fill(0), Array<u16>(REGIONS).fill(0)];
    for (const port of ports_of_nation()) {
        const { region: where, industry: more, commerce } = port_economy_ptr(port);
        const weight = port_ptr(port).flags & SMALL_THEN ? 2 : 1;
        industry[where] = u16(industry[where]! + more);
        economy[where] = u16(economy[where]! + mul16(weight, commerce));
    }
    const is_supplied = (where: number): boolean => industry[where]! >= 300; // not a table size
    let reaches = is_supplied(region);
    if (region === Region.east_africa) {
        reaches &&= is_supplied(Region.west_africa) || is_supplied(Region.middle_east);
    }
    for (let on_the_way: number = Region.middle_east; on_the_way < region; on_the_way++) {
        reaches &&= is_supplied(on_the_way);
    }
    if (reaches) {
        palace_report_region_value(region, udiv16(economy[region]!, g.sphere_divisors(region)));
        return;
    }
    const needs_article = region === Region.new_world || region === Region.middle_east || region === Region.far_east;
    ui_ruler_say(needs_article ? 1416 : 456);
    ruler_goes_on(() => {
        text_put_space();
        text_print_message(region_name(region));
        text_put_space();
        text_print_message(1415);
    });
}

/** How many ports belong to the nation of this palace, its capital included. Supply ports don't count. @addr 1E5F:C4FF */
export function palace_count_nation_ports(): u8 {
    return u8(ports_of_nation().length);
}

/** Meet Ruler > Sphere of Influence: one part of the world after another, until the player presses Esc. @addr 1E5F:C54C */
export function palace_cmd_sphere_of_influence(): void {
    palace_ruler_welcome();
    const ports = palace_count_nation_ports();
    if (ports === 1) {
        ruler_says(1048);
        return;
    }
    ruler_says(453);
    for (;;) {
        ui_ruler_say(883, ports);
        const region = palace_sphere_choose_region();
        if (region === CANCELLED) {
            break;
        }
        if (palace_sphere_region_table(region) !== 0) {
            palace_calc_region_income(region);
        }
    }
    ruler_says(454);
}
