// Fleet Info: the ships of a fleet on the sea, and below them its commodore and what the fleet is worth (JohanLi's fleet-info.md). Battles use it too, for
// any fleet.
import { G, g } from "../../gen/globals.ts";
import type { FleetId } from "../../gen/ids.ts";
import { FLEET_SHIPS } from "../../gen/limits.ts";
import type { Fleet, Person, ShipSlot } from "../../gen/types.ts";
import { gfx_fill_rect, gfx_fill_rect_planes } from "../../kl/gfx/fill.ts";
import { gfx_put_planar_far } from "../../kl/gfx/planar.ts";
import { int_abs, uint_min } from "../../kl/math.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { pal_fade_to_black, pal_fade_to_target, pal_set_target } from "../../kl/pal/fade.ts";
import { text_puts, text_set_pos } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { gfxContext } from "../../machine/gfx_trace.ts";
import { GAME_H, SCREEN_W } from "../../machine/vga.ts";
import { idiv16, mul16, s16, shl16, u16, u8, udiv16 } from "../../x86/int.ts";
import { text_print_message } from "../core/messages.ts";
import { fleet_ptr, person_ptr, ship_ptr, ship_type_ptr, supply_ptr } from "../core/tables.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { pic_draw_ship } from "../ui/pictures.ts";
import { gfx_draw_sailor_portrait } from "../ui/portraits.ts";
import { covers_view, ui_open_window, ui_window_close } from "../ui/window.ts";
import { fair_split } from "./crew_split.ts";
import { GUN_KIND, is_ship, type Sailing, ship_speed_now } from "./ships.ts";

const Message = {
    no_ship: 918, commodore: 919, sea_level: 920, battle_level: 921, tacking_and_crew: 922, power_and_guns: 923, durability_and_strength: 924,
} as const;

const SEA = 0x2BA0; // in g.frame_gfx: 16 x 16 pixels
const PANEL_Y = 304;

function draw_sea(): void {
    const size = 16;
    for (let x = 0; x < SCREEN_W; x += size) {
        for (let y = 0; y < 320; y += size) {
            gfx_put_planar_far(u16(x >> 3), u16(y), 2, size, 0, SEA, mem_get_seg(g.frame_gfx));
        }
    }
}

/** The ships of a fleet with their places in it. */
const ships_of = (fleet: Fleet): (readonly [place: u8, ship: ShipSlot])[] =>
    Array.from({ length: FLEET_SHIPS }, (_, place) => [u8(place), fleet.ships(u8(place))] as const).filter(([, ship]) => is_ship(ship));

/** Draws the ships in their formation, the first one in the middle. */
function draw_ships(ships: ReturnType<typeof ships_of>): void {
    ships.forEach(([place, ship], n) => {
        const [x_col, row] = [g.fleet_formation_xy(u16(2 * n)), g.fleet_formation_xy(u16(2 * n + 1))];
        gfxContext.during({ place }, () => pic_draw_ship(x_col, shl16(row, 4), ship_ptr(ship.ship).type));
    });
}

/** The panel for the numbers, with a frame of four lines; its left part, for the commodore, has another colour. */
function draw_panel(): void {
    gfx_fill_rect(0, PANEL_Y, SCREEN_W >> 3, GAME_H - PANEL_Y, 0);
    const fill = (inset: number, right: number, color: u16): void => {
        gfx_fill_rect_planes(s16(inset), s16(PANEL_Y + inset), s16(right), s16(GAME_H - 1 - inset), color);
    };
    [13, 14, 10, 0].forEach((color, n) => fill(n + 1, SCREEN_W - 2 - n, u16(color)));
    fill(5, 255, 8); // not a table size
}

function write_commodore(p: Person): void {
    gfx_fill_rect(1, 312, 8, 80, 0);
    gfx_draw_sailor_portrait(1, 312, p);
    text_set_pos(11, 314);
    text_print_message(Message.commodore, p.given_name);
    text_set_pos(21, 330);
    text_printf(G.fmt_fleet_info_name, p.family_name);
    text_set_pos(11, 356);
    text_print_message(Message.sea_level, p.sea_level);
    text_set_pos(11, 378);
    text_print_message(Message.battle_level, p.battle_level);
}

const MOST_FIGHTERS = 300;
/** How many sailors of a ship fight, at most 300. */
const fighters_of = ({ sailors }: ShipSlot, helm: u8, lookout: u8): u16 => uint_min(MOST_FIGHTERS, u16(idiv16(s16(mul16(100 - helm - lookout, sailors)), 100)));

/** What a ship is worth in a battle ("Battles"): durability, sailors who fight, and as many guns as they can fire. */
function fighting_strength(ship: ShipSlot, fighters: u16): u16 {
    const kind = ship.status & GUN_KIND;
    const guns = mul16(uint_min(ship.guns, fighters), u16(u16(2 * g.gun_range(kind)) + g.gun_strength(kind)));
    return u16(2 * ship.durability + udiv16(u16(guns), 10) + fighters);
}

/** What is only known of the hero's own ships; for other fleets the game takes what is usual. */
interface Crew extends Sailing {
    readonly lookout: u8;
}

/**
 * Shows a fleet until a key is pressed. Tacking and Power are those of the slowest ship, Durability that of the weakest, the rest are sums. The ship
 * of another fleet counts as half loaded: for five large types that is too much for 16 bits, so they seem to stand still.
 *
 * The screen is black before and gets its own palette, so the caller has to draw everything again. A fleet without ships stays in the dark:
 * the menus don't ask for one.
 * @addr 0FC4:D221
 */
export function fleet_show_formation(id: FleetId): void {
    const fleet = fleet_ptr(id);
    const is_own = g.hero.fleet === id;
    pal_fade_to_black();
    gfxContext.during({ scene: "fleet info", fleet: id }, () => {
        const ships = ships_of(fleet);
        draw_sea();
        covers_view();
        draw_ships(ships);
        if (ships.length === 0) {
            ui_open_window(20, 128, 30, 96, 0);
            text_puts(G.str_no_ship_colors);
            text_set_pos(22, 144);
            text_print_message(Message.no_ship);
            ui_wait_key_caret();
            ui_window_close();
            return;
        }
        draw_panel();
        write_commodore(person_ptr(fleet.admiral));

        const angle = u8(int_abs(s16(((g.wind & 0x38) >> 3) - g.hero_fleet.heading))); // the hero's, also for other fleets
        let [slowest, slowest_speed]: [ShipSlot, s16] = [fleet.ships(0), 10000];
        let durability: s16 = 100;
        let [sailors, guns, strength]: [u16, u16, u16] = [0, 0, 0];
        for (const [place, ship] of ships) {
            const crew: Crew = is_own ? supply_ptr(place)
                : { captain: fleet.admiral, helm: 50, lookout: 25, load: u16(idiv16(s16(ship_type_ptr(ship_ptr(ship.ship).type).capacity), 2)) };
            sailors = u16(sailors + ship.sailors);
            guns = u16(guns + ship.guns);
            const fair = is_own ? fair_split(ship.sailors, crew) : undefined;
            strength = u16(strength + fighting_strength(ship, fair ? uint_min(MOST_FIGHTERS, fair.combat) : fighters_of(ship, crew.helm, crew.lookout)));
            const speed = s16(ship_speed_now(ship, crew, angle));
            if (speed < slowest_speed) {
                [slowest, slowest_speed] = [ship, speed];
            }
            durability = Math.min(durability, ship.durability) as s16;
        }
        text_set_pos(34, 320);
        text_print_message(Message.tacking_and_crew, slowest.turn, sailors);
        text_set_pos(34, 344);
        text_print_message(Message.power_and_guns, slowest.power, guns);
        text_set_pos(34, 368);
        text_print_message(Message.durability_and_strength, durability, strength);
        pal_set_target(G.info_palette);
        pal_fade_to_target();
        ui_wait_key_caret();
    });
}
