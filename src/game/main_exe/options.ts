// Compatibility options (decomp repo, docs/port/options.md: the full list, including those not ported yet). Every option
// is off by default: off = the original's behaviour, bugs included. An option is added here together with the ported code
// it changes, with a comment in the form below, so that hovering over `opt.name` explains it, and with a text for the player in
// OPTION_TEXTS.
import { SUPPORT_COSTS } from "../shared/rules.ts";

/** @unsaved LiveHost saves which options are on */
const on = new Set<string>();

/**
 * The options, read-only: `if (opt.leap_year) ...`. Off (false) means: do what the original does. Hover over one to see what
 * it changes. Only setOption changes them.
 */
export const opt = {
    /**
     * **Bug fix: leap years.**
     * - Off (original): February always has 28 days, because the game tests for leap years wrongly.
     * - On: February has 29 days in 1524, 1528, ... 1552.
     * - Side effects: dates shift by a day after each leap day, so dated events and random rolls can come out differently.
     * - Takes effect: with the next month in the game, because the length of a month is looked up when it begins.
     */
    get leap_year(): boolean {
        return on.has("leap_year");
    },
    /**
     * **Bug fix: signs and large numbers in texts.**
     * - Off (original): a negative number that is filled up with zeros looks like `000-5`, and an unsigned 32-bit number from 2^31 on is
     *   a single wrong character.
     * - On: `-0005`, and the right number.
     * - Side effects: none. As far as we know, no text of the game shows such a number.
     * - Takes effect: with the next text.
     */
    get printf_sign_padding(): boolean {
        return on.has("printf_sign_padding");
    },
    /**
     * **Bug fix: the missing colon in the battle orders.**
     * - Off (original): "Turn  1     Attack". The text has a Japanese colon, which the English version can't draw.
     * - On: "Turn  1  :  Attack", with an ordinary colon. Nothing else moves.
     * - Side effects: none.
     * - Takes effect: with the next text.
     */
    get dbcs_colon(): boolean {
        return on.has("dbcs_colon");
    },
    /**
     * **Bug fix: the speed of a ship in Ship Info and Assign Crew.**
     * - Off (original): how well the ship sails is looked up with its type, in a table that goes by kinds of sails. So a Kansen and a
     *   Full-rigged Ship seem slower than they should (6 in place of 8, 8 in place of 10), a Brigantine, a Sloop or a galley faster (10 in
     *   place of 8).
     * - On: it's looked up with its sails, for wind from behind.
     * - Side effects: Fleet Info and, at sea, the panel on the left can show Tacking and Power of another ship, because they look for the slowest one
     *   in the same way. The ships are as fast as ever.
     * - Takes effect: the next time the window is drawn.
     */
    get nominal_speed_sails(): boolean {
        return on.has("nominal_speed_sails");
    },
    /**
     * **Bug fix: "press any key" sometimes doesn't notice the key.**
     * - Off (original): about every other key press is thrown away where the game waits for any key without the blinking arrow, e.g. at
     *   KOEI's logo after Quit Game.
     * - On: the first key counts.
     * - Side effects: none.
     * - Takes effect: at once.
     */
    get any_key_lost(): boolean {
        return on.has("any_key_lost");
    },
    /**
     * **Bug fix: "Power" and "Tacking" at sea.**
     * - Off (original): the panel on the left shows the Tacking of the slowest ship under "Power", and its Power under "Tacking".
     * - On: each bar is under its own name.
     * - Side effects: none; the fleet sails as fast as before.
     * - Takes effect: when the panel is drawn the next time, e.g. after the next key that steers.
     */
    get panel_power_tacking(): boolean {
        return on.has("panel_power_tacking");
    },
    /**
     * **Bug fix: the Pocket Watch.**
     * - Off (original): the minutes are 0, 30 or 60, and the afternoon begins at 8:00, so at 10:40 in the morning it says "10:60 PM".
     * - On: 0, 20 or 40, and PM from noon on.
     * - Side effects: none.
     * - Takes effect: with the next look at the watch.
     */
    get pocket_watch_time(): boolean {
        return on.has("pocket_watch_time");
    },
    /**
     * **Bug fix: ships and people after a menu.**
     * - Off (original): when one of the menus of the command buttons, a map or the table of the ships closes, the view is drawn again without the fleets at sea and without the hero and the people in a town;
     *   they come back with the next tick or step, so they blink.
     * - On: they are drawn again at once, as they were.
     * - Side effects: none; only drawing.
     * - Takes effect: when the next menu closes.
     */
    get sprites_after_menu(): boolean {
        return on.has("sprites_after_menu");
    },
    /**
     * **Bug fix: using the last item again and again.**
     * - Off (original): when the hero's last item has been used up, an empty list of items appears. Enter there chooses the item that is gone, and it
     *   works once more, as often as one likes.
     * - On: without items the list doesn't come back.
     * - Side effects: none.
     * - Takes effect: the next time the list would appear.
     */
    get last_item_again(): boolean {
        return on.has("last_item_again");
    },
    /**
     * **Bug fix: a sextant without a mate who could use it.**
     * - Off (original): a hero without Celestial Navigation who uses a quadrant, a sextant or a theodolite has to choose a mate. Without any mates the list is empty, but Enter still chooses somebody:
     *   whoever was first in the last list on the screen. If that person knows Celestial Navigation, the position is right.
     * - On: without mates there is no list; the hero tries it himself, as he does after Esc.
     * - Side effects: none.
     * - Takes effect: at once.
     */
    get instrument_without_mates(): boolean {
        return on.has("instrument_without_mates");
    },
    /**
     * **Bug fix: the price of a port's specialty in Market Rate.**
     * - Off (original): in ten ports whose specialty is a spice (Hormuz, Goa, Ternate, ...), "Sells at" shows the price of something else, e.g. in
     *   Banda 75 gold or so for Nutmeg, which is the price of Coral.
     * - On: it's the price that Buy Goods asks.
     * - Side effects: none. Buy Goods has always been right.
     * - Takes effect: the next time the table is drawn.
     */
    get market_rate_specialty(): boolean {
        return on.has("market_rate_specialty");
    },
    /**
     * **Bug fix: whose skill in Negotiation counts in the market.**
     * - Off (original): at the first offer that is too low, the hero's counts, as it should. If he doesn't have it, it's that of the
     *   bookkeeper at the next offer. So a bookkeeper with Negotiation but without Accounting gets the hero the lowest price at the second try.
     * - On: it's always the hero's.
     * - Side effects: without it haggling is a little harder for a hero with such a bookkeeper.
     * - Takes effect: at once.
     */
    get haggle_hero_skill(): boolean {
        return on.has("haggle_hero_skill");
    },
    /**
     * **Bug fix: one key too many after paying back a debt.**
     * - Off (original): the last text in the bank's Repay needs two key presses.
     * - On: one is enough, as everywhere else.
     * - Side effects: none.
     * - Takes effect: the next time.
     */
    get bank_repay_extra_key(): boolean {
        return on.has("bank_repay_extra_key");
    },
    /**
     * **Bug fix: the greeting of the Item Shop in the night.**
     * - Off (original): the shop sells its secret item from 2:00 to 3:00, but would tell about it from 4:00 to 6:00, when it's closed. So nobody
     *   ever reads "For a limited time only, we are selling some really special items that you don't usually see."
     * - On: the shop says it from 2:00 to 3:00.
     * - Side effects: none.
     * - Takes effect: the next time the hero comes in.
     */
    get item_shop_night_greeting(): boolean {
        return on.has("item_shop_night_greeting");
    },
    /**
     * **Bug fix: the next rank of a Duke at the House of Fortune.**
     * - Off (original): Career tells a Duke that he needs some 13,000 to 23,000 more fame points for the next rank. There is none.
     * - On: it says nothing about his rank, only about his levels.
     * - Side effects: none.
     * - Takes effect: at once.
     */
    get fortune_duke_rank(): boolean {
        return on.has("fortune_duke_rank");
    },
    /**
     * **Bug fix: recruiting sailors with very much gold.**
     * - Off (original): the game works out for how many sailors the gold is enough, but keeps only the last 16 bits of that number: with gold for 65,546
     *   sailors the hero can recruit 10. It takes about 400,000 gold or more, and even then it happens only once in some 300 visits.
     * - On: the hero can recruit as many as want to come.
     * - Side effects: none.
     * - Takes effect: at once.
     */
    get recruit_rich(): boolean {
        return on.has("recruit_rich");
    },
    /**
     * **Bug fix: a hero with a high title and high levels hires mates.**
     * - Off (original): every title should help by 10 %, but with a product from 32,768 on it does the opposite. A Duke with levels of 45 together can
     *   hire fewer people than somebody without a title: nobody good wants to sail with him.
     * - On: every title helps.
     * - Side effects: none.
     * - Takes effect: at once, in the Pub and in the Lodge.
     */
    get hire_high_rank(): boolean {
        return on.has("hire_high_rank");
    },
    /**
     * **Bug fix: a generous round in a poor port.**
     * - Off (original): the more the guests of the Pub get to drink, the more likely they tell where goods sell well, and not about a port nearby. In ports
     *   with an Economy below 92, about a quarter of them, 50 bottles are more than the game can deal with, and then it's always about a port.
     * - On: then it's always about goods, if the hero has any on board.
     * - Side effects: other random numbers come up afterwards.
     * - Takes effect: with the next round.
     */
    get treat_rumor_wrap(): boolean {
        return on.has("treat_rumor_wrap");
    },
    /**
     * **Bug fix: what a waitress says about the hero's job.**
     * - Off (original): "If you are looking for , I believe it's around 32°N 13°E." when he has to deliver a letter, and "in the area ofIberia" for a
     *   transport.
     * - On: the name of the port is there, and the space.
     * - Side effects: none.
     * - Takes effect: with the next question.
     */
    get waitress_job_texts(): boolean {
        return on.has("waitress_job_texts");
    },
    /**
     * **Bug fix: goods that no waitress has heard of.**
     * - Off (original): a waitress knows the specialties of the ports in Europe and around the Mediterranean, and what the Markets of a region sell. Cinnamon, Nutmeg, Tobacco and Ivory, about which a
     *   Guild or a ruler can ask, are only the specialties of ports farther away: "Sorry, I don't know." The waitresses of Malacca, Banda, Havana, San Jorge and Sofala say so about what their own
     *   Market sells.
     * - On: she names her own port first, if it's known for the goods. If she finds nothing else, she names a port in her own region, or else the region where such a port is.
     *   With `hidden_ports_unmentioned` never because of a port that your story hides.
     * - Side effects: none.
     * - Takes effect: the next time that you ask her.
     */
    get waitress_far_goods(): boolean {
        return on.has("waitress_far_goods");
    },
    /**
     * **Bug fix: a letter that is missing at the start of a line.**
     * - Off (original): some sentences are put together from several texts. When such a text begins with a word that doesn't fit into the line any
     *   more, the word goes to the next line, but its second letter is written over the first: "... that Athens is in / he area of".
     * - On: "the area of".
     * - Side effects: none.
     * - Takes effect: with the next text.
     */
    get text_first_letter(): boolean {
        return on.has("text_first_letter");
    },
    /**
     * **Bug fix: loyalty for wages that a mate doesn't get.**
     * - Off (original): wages are kept in tens of gold, but every 5 gold more make a mate more loyal. So if you offer 109 in place of 100, again and again,
     *   he becomes a little more loyal each time and still gets 100.
     * - On: only what he really gets counts.
     * - Side effects: none.
     * - Takes effect: with the next raise.
     */
    get wages_in_tens(): boolean {
        return on.has("wages_in_tens");
    },
    /**
     * **Bug fix: a key too many after putting something on.**
     * - Off (original): after YES to "Will you put it on?" the question stays on the screen until another key is pressed. After NO it goes away at once.
     * - On: it goes away at once after YES, too.
     * - Side effects: none.
     * - Takes effect: the next time something is put on.
     */
    get equip_extra_key(): boolean {
        return on.has("equip_extra_key");
    },
    /**
     * **Bug fix: the table of the ships stays.**
     * - Off (original): the table of the ships that belongs to Transfer Cargo, Assign Crew and some other items of Fleet and Crew stays on the screen when they are over, behind the menu, until that is closed.
     * - On: it goes away with the item that has opened it.
     * - Side effects: none.
     * - Takes effect: the next time such an item is over.
     */
    get ship_table_left(): boolean {
        return on.has("ship_table_left");
    },
    /**
     * **Bug fix: the sailors that Crew shows.**
     * - Off (original): how many sailors are at the helm and on lookout is rounded down, and the rest is shown as ready for combat, even if their share is 0 %: 16 sailors with 74 %, 26 % and 0 % are 11, 4 and 1.
     *   But what counts are the percentages, each rounded down again: the last man never fights.
     * - On: who is left over goes where the rounding has cut off most: 12, 4 and 0. And these numbers count: in battles, for the speed, on lookout, and in "Battles" of Fleet Info.
     * - Side effects: at most one man more or less for each task. Who counts as a lookout in a battle is another option, `combat_share`.
     * - Takes effect: at once.
     */
    get crew_split_rounding(): boolean {
        return on.has("crew_split_rounding");
    },
    /**
     * **Keyboard: one key or click ends the intro.**
     * - Off (original): a key leads from the intro to its title picture, and a second key from there to the title menu. During the logos only Esc does it, and
     *   only when they are over; later Enter, Space or a click, at the end of the scene that plays. Keys pressed while a scene is unpacked or drawn are lost.
     * - On: any key or click, also during the logos and while a scene is drawn, leads straight to the title menu (open_exit).
     * - Side effects: none; the intro has no random numbers.
     * - Takes effect: at once.
     */
    get intro_one_key(): boolean {
        return on.has("intro_one_key");
    },
    /**
     * **Keyboard: Esc or the right button asks whether to skip the ending.**
     * - Off (original): an ending (END.EXE) can't be skipped; it lasts about 2 to 4 minutes. Esc and the right button go on at its arrows like any key or click, and in its book
     *   nothing reads them.
     * - On: during an ending Esc (the gamepad's B) or the right button (a long press, a second finger) doesn't reach the game: the page asks "Skip the ending?" while the game stands
     *   still, music and pictures, with No chosen at first (LiveHost, InputSource.asksToSkip). Yes: the music stops, the screen goes black and the title menu comes, as after the
     *   ending's last click (EndingSkipped, end_skipped). No, or Esc again: it goes on where it stood. Elsewhere Esc and the right button are what they always were.
     * - Side effects: none. Only Yes goes into the log, as `{ skip: true }`, so a game played again skips at the same read.
     * - Takes effect: at once.
     */
    get ending_skip(): boolean {
        return on.has("ending_skip");
    },
    /**
     * **Keyboard: only the arrow keys make the hero walk.**
     * - Off (original): in a town every key lets the hero take a step in the direction of the last arrow key, also Esc, and F1 to F4 once their menu is closed. So does a click on one of the
     *   four command buttons, in the direction of the mouse.
     * - On: only the arrows and 8 4 6 2 on the number pad do, and a click that opens nothing.
     * - Side effects: other random numbers come up afterwards, because the people in the streets move differently when he stands.
     * - Takes effect: at once.
     */
    get town_any_key_walks(): boolean {
        return on.has("town_any_key_walks");
    },
    /**
     * **Keyboard: F1 to F4 close their menu again, or go to another one.**
     * - Off (original): in the menus of the four command buttons these keys do nothing; Esc closes a menu.
     * - On: the key of the open menu closes it, and another one closes it and opens its own menu. Right goes on to the menu of the next button, Left to that of the one before, and around
     *   (the arrow keys, 4 and 6 of the number pad, and the gamepad's cross); they have nothing else to do there, because these menus have one column. Also in the Options of Navigation, but not
     *   in lists, windows and questions that a menu has led to.
     * - Side effects: none.
     * - Takes effect: at once.
     */
    get menu_keys(): boolean {
        return on.has("menu_keys");
    },
    /**
     * **Keyboard: keys that lead somewhere directly.**
     * - Off (original): letters and Esc do nothing of their own in a town or at sea.
     * - On: in the street and at sea Esc opens the Options of Navigation, J the journal and I the items; J and I also close them. M opens the Port Map; M there goes
     *   on to the Chart, the map of the world; and M there closes it. At sea M opens the Chart at once. Nothing happens if there is nothing to show.
     *   At sea the original stops the time with Esc; with this option only 0 does. There 5 chooses a destination, and 5 again takes the place, like Enter.
     *   In a battle M, A, I, P, O, W, T and E choose Move, Attack, Info, Plan, Order, Wait, Item and Escape in the menu of the flagship, and W doesn't ask "Is it OK to end the turn?".
     *   In a duel 1, 2 and 3 above the letters take the first, second and third move at once. On the number pad 2 and 8 move the cursor as in every menu, and 1 and 3 do nothing.
     *   Space is Enter in menus, lists, YES / NO, on the number pad, for hexes and places on a map, and where the blinking arrow waits after somebody has spoken; not where a name is typed. In
     *   the street and at sea it stays what it is. W, A, S and D, by their place on the keyboard (Z Q S D on a French one), are the arrow keys on maps: in the street, at sea, for the place for
     *   going ashore, on the Port Map and the Chart; not in menus, lists and battles, where they are letters.
     * - Side effects: none.
     * - Takes effect: at once.
     */
    get more_shortcuts(): boolean {
        return on.has("more_shortcuts");
    },
    /**
     * **Keyboard: the arrow keys steer the fleet.**
     * - Off (original): at sea only the number keys steer: 8 is north, 9 north-east, 6 east and so on around the number pad. The arrow keys do nothing.
     * - On: the arrow keys steer, too, and two that are held together go diagonally: up and right is north-east. The fleet keeps its heading until the next key, as
     *   with the number keys. They also choose the place for going ashore: each goes around the fleet in its
     *   direction. The original knows only 4 and 6 there.
     * - Side effects: none.
     * - Takes effect: at once.
     */
    get arrow_keys_steer(): boolean {
        return on.has("arrow_keys_steer");
    },
    /**
     * **Keyboard: the arrow keys sail and aim in battles.**
     * - Off (original): the arrow keys move a cursor from hex to hex, and Enter takes the one where it is. So a step of a course needs up to four keys, and which ones depends on the column.
     * - On: in Move, Up sails one hex ahead, Left and Right turn by 60° and sail one, Down takes the last step back, and Enter ends the course. What isn't possible does nothing. A ship that turns where
     *   it is does so with Left and Right, too. In Attack, Order, Target and Other Ships the cursor begins at the nearest ship, and the arrows jump from one marked ship to the next.
     *   2, 4, 6 and 8 move the cursor from hex to hex as before, and then Enter takes the hex where it is.
     * - Side effects: none. A step costs the same points as with the cursor.
     * - Takes effect: the next time a hex is chosen.
     */
    get battle_course_keys(): boolean {
        return on.has("battle_course_keys");
    },
    /**
     * **Mouse: a click in the street leads the hero there.**
     * - Off (original): he takes steps in the direction in which the mouse was moved last, wherever the pointer is.
     * - On: he walks towards the pointer as long as the button is held, the longer way first, and stops when he is there. Houses in his way he goes around, as with the arrow keys.
     *   Right of the map a click only counts in the first 96 pixels, which is how wide the boxes at its left are, and not in the rows of the compass: farther on are the command buttons.
     * - Side effects: none. The directions are walked as in the original.
     * - Takes effect: at once.
     */
    get click_walks_there(): boolean {
        return on.has("click_walks_there");
    },
    /**
     * **Mouse: a click beside a menu closes it.**
     * - Off (original): it does nothing. The code for it is there, but it only works if the button is released within 50 millionths of a second. Beside a list it works.
     * - On: it closes every menu that Esc closes; also the choice of a place for going ashore. While one of the menus Fleet, Crew, Info and Navigation is open, a click on another one of these buttons
     *   opens its menu at once (with option `menu_keys`, as F1 to F4 do). On another window that is open it does nothing, e.g. on "Remaining Cargo" beside a ship's cargo; also in lists.
     *   The Settings, the dice and the choice of the hero say where their window is, which the original forgets (`set_forgotten_window` in ui/menu.ts).
     * - Side effects: none.
     * - Takes effect: at once.
     */
    get click_beside_closes(): boolean {
        return on.has("click_beside_closes");
    },
    /**
     * **Mouse: the item under the pointer is the selected one.**
     * - Off (original): the cursor of a menu or a list only goes to the mouse while a button is pressed.
     * - On: it follows the pointer whenever that moves over an item. The arrow keys still move it, until the mouse moves again.
     * - Side effects: none.
     * - Takes effect: at once.
     */
    get hover_selects(): boolean {
        return on.has("hover_selects");
    },
    /**
     * **Mouse: a click between two items counts for the nearer one.**
     * - Off (original): in the 8 pixels between two items of a menu, or the 16 between YES and NO, a click does nothing.
     * - On: it chooses the item that is nearer, and with `hover_selects` the pointer selects it there. The same between the letters of the name keyboard. Not
     *   beside the first and the last item. For fingers: on a phone the lines of a menu are very small.
     * - Side effects: none.
     * - Takes effect: at once.
     */
    get click_between_items(): boolean {
        return on.has("click_between_items");
    },
    /**
     * **Mouse: the compass of the streets and the wheel at sea reach farther.**
     * - Off (original): each direction is a small rectangle on its arrow or spoke, which ends about 50 pixels from the middle of the compass and 70 from that of the wheel; those of the compass lie a little too low. Between them a click does nothing, or
     *   in the streets something else. And the pointer over them is the plain arrow.
     * - On: each is a quarter of a circle of 72 pixels, or an eighth of one of 96, without gaps; not under the command buttons. The pointer there is the arrow of that way. The hub of the wheel, with
     *   which one chooses a destination, stays as it is.
     * - Side effects: none. For fingers: they miss such a small place easily.
     * - Takes effect: at once.
     */
    get compass_reach(): boolean {
        return on.has("compass_reach");
    },
    /**
     * **Mouse: a button that is held to walk or to steer opens no menu.**
     * - Off (original): the menu of a command button opens as soon as the pointer comes there with the button pressed, and at sea the choice of a destination on the wheel's hub.
     * - On: only if the button was pressed there. Else nothing happens there: the hero stands, and the fleet keeps its course.
     * - Side effects: none.
     * - Takes effect: at once.
     */
    get held_opens_nothing(): boolean {
        return on.has("held_opens_nothing");
    },
    /**
     * **Mouse: a click in the streets is one step.**
     * - Off (original): the hero walks as long as a button is pressed, a step every 1/15 s, or 1/7.5 s with Graphics Delay. So a click is one step or two, as it happens.
     * - On: a click or a tap is one step, on the compass and on the map. While the button stays pressed he walks on after a quarter of a second.
     * - Side effects: none. The page does it: for that quarter of a second the game doesn't see the button.
     * - Takes effect: at once.
     */
    get click_one_step(): boolean {
        return on.has("click_one_step");
    },
    /**
     * **Mouse: the pointer doesn't change what a key means.**
     * - Off (original): in the streets any key means the command button or the arrow that the mouse pointer happens to be on: F4 with the mouse on "Fleet" opens Fleet. At sea it is so while the time
     *   stands still.
     * - On: the pointer counts only for clicks. The page does its part: after a key the mouse is as good as away until it moves, so YES and NO appear below their question and not where it lies.
     * - Side effects: none.
     * - Takes effect: at once.
     */
    get keys_ignore_pointer(): boolean {
        return on.has("keys_ignore_pointer");
    },
    /**
     * **Convenience: automatic saves.**
     * - Off (original): the game is only saved when the player does it.
     * - On: it's also saved when the hero sets sail, at most every 5 minutes, in slots 9 and 10 by turns. The menu Save shows these two in grey. It's an ordinary saved game: loaded, the hero is in
     *   the street before the Harbor, and the DOS game can load it, too.
     * - Side effects: none, the running game stays as it is, byte by byte. The file has a mark in a byte that the original never uses.
     * - Takes effect: with the next departure, and the next time the list of saved games opens.
     */
    get auto_save(): boolean {
        return on.has("auto_save");
    },
    /**
     * **Convenience: quick battles.**
     * - Off (original): each ship of the computer takes its time, with ten ships on each side up to a minute between two turns of the player.
     * - On: meanwhile the game runs at 4 times its speed, or at the player's own if that is higher; at his own when his flagship is shot at or boarded. The music keeps its tempo.
     * - Side effects: none. It is a matter of the host's speed (machine/pace.ts): nothing is left out, and the random numbers are the same.
     * - Takes effect: with the next ship's turn.
     */
    get quick_battles(): boolean {
        return on.has("quick_battles");
    },
    /**
     * **Mouse: the number pad in the hand.**
     * - Off (original): the picture in its upper left corner is a handle with which the mouse can move the number pad. While the button is held the pad is gone, and afterwards it shows no number until the next key, though
     *   the number is still there. A click is enough for that.
     *   And when the mouse is pulled along the bar and leaves it quickly, the number stays where the pointer was seen on the bar the last time, short of the maximum or of 0.
     * - On: an outline shows where it goes, and the number is there afterwards. A click does nothing. The bar follows the mouse until the button is released, also when that is beyond its ends.
     * - Side effects: none.
     * - Takes effect: at once.
     */
    get number_pad_drag(): boolean {
        return on.has("number_pad_drag");
    },
    /**
     * **Mouse: a long list is pulled by its rows.**
     * - Off (original): while the button is held, the cursor follows the pointer, and the row where it is released is chosen. Only the scroll bar scrolls.
     * - On: the same in a list that fits into its window. If there are more rows, e.g. the ports in Auto Sail, a list pulled up or down goes with the pointer, so that the row stays under it, and
     *   nothing is chosen. After a quick pull it goes on for a while, until it is slow, or the next click or key stops it. A click that moves less than half a row chooses, as before.
     *   For fingers: on a phone the scroll bar is very small.
     * - Side effects: none.
     * - Takes effect: at once.
     */
    get list_drag(): boolean {
        return on.has("list_drag");
    },
    /**
     * **Keyboard: Left and Right on the number pad.**
     * - Off (original): the arrow keys Left and Right do nothing there; Up takes the maximum and Down 0. So a gamepad, which has no digits, can choose nothing else.
     * - On: Left and Right change the number by 1. While one is held it goes faster: by 10, 100 and so on, but never by more than a tenth of the maximum. So does the mouse wheel, up for more,
     *   a notch for each step; turned on quickly, by 10, 100 and so on.
     * - Side effects: none.
     * - Takes effect: at once.
     */
    get number_pad_steps(): boolean {
        return on.has("number_pad_steps");
    },
    /**
     * **Keyboard: the arrows on the name keyboard**.
     * - Off (original): on the keyboard on the screen where a name is typed (`name_entry`: the hero's names, a ship's, a port's) the arrow keys do nothing. A key of the real keyboard presses
     *   its key on the screen and takes the cursor there; Enter finishes the name. So a gamepad, which has no letters, can't type one.
     * - On: the arrow keys (the gamepad's cross and stick) move the cursor over the keys as they are drawn, held again and again: Left and Right round in a row, Up and Down through all rows
     *   in the same column (the four keys at the top are three letters wide; in the last, shorter row the nearest key), and the next Up or Down goes on in that column. After the arrows have
     *   moved the cursor, Enter (the gamepad's A) presses the key under it, again and again; a key typed or clicked ends that, and Enter finishes again. The game tells the page while the name
     *   keyboard waits (`host.typesName`), and the gamepad's X, elsewhere F1, sends Backspace there, which deletes the last letter. The keyboard's own keys do what they always did.
     * - Side effects: none.
     * - Takes effect: at the next key.
     */
    get name_keys_move(): boolean {
        return on.has("name_keys_move");
    },
    /**
     * **Convenience: Enter, Backspace and Del on the number pad.**
     * - Off (original): Enter takes what was calculated up to the last + or -, or the number typed last: 5 + 3 Enter gives 5, and 5 * 3 Enter
     *   gives 3. Only "=" calculates. Backspace and Del do nothing; only Down clears everything, like the button AC.
     * - On: Enter works out the rest first: 8 and 15. After "=" or without a calculation nothing changes. Backspace takes the last digit away, also of a result or of the maximum, and Del is AC.
     * - Side effects: none.
     * - Takes effect: at once.
     */
    get number_pad_enter(): boolean {
        return on.has("number_pad_enter");
    },
    /**
     * **Mouse: the wheel scrolls.**
     * - Off (original): the game knows no wheel.
     * - On: a notch scrolls a list by a row, down to the next ones; with hover_selects the cursor stays under the pointer, on another entry then. In the journal down turns to the next page and
     *   up to the one before. With option `map_scroll` it moves the Port Map and the map of a place in the Chart one step up or down. Nowhere else does it do anything; on the number pad see
     *   `number_pad_steps`.
     * - Side effects: none. The page sends the notches as inputs of their own, which the game takes only where it waits for them (ui/wheel.ts).
     * - Takes effect: at once.
     */
    get mouse_wheel(): boolean {
        return on.has("mouse_wheel");
    },
    /**
     * **Mouse: holding the button on "less" or "more".**
     * - Off (original): in Assign Crew and Rations a click on one of the buttons beside a bar changes the number once, when the button is released. A held Enter goes on.
     * - On: it changes at once when the button goes down, and while it is held on that button, again after 0.4 s and then ten times a second. It stops while the pointer is elsewhere and goes on
     *   when it comes back. A finger on a touch screen holds it at once, too, as in the streets.
     * - Side effects: none.
     * - Takes effect: the next time such a window opens.
     */
    get hold_less_more(): boolean {
        return on.has("hold_less_more");
    },
    /**
     * **Keyboard: walking diagonally in towns.**
     * - Off (original): the hero walks only up, down, left and right. 7, 9, 1 and 3 on the number pad are like any other key (see `town_any_key_walks`).
     * - On: they walk towards their corner by turns: 7 one step up, one to the left, one up, and so on, as long as the key is held; each press is a step, the next one in the other direction. He keeps looking one way meanwhile: the one of the two in which he looked already, else up or down. So do
     *   two arrow keys that are held together, and the gamepad's cross. The gamepad's stick mixes the two directions by its angle, worked out anew for each step: at 30° from up about two steps up
     *   and one to the left; near an axis (15°) it walks straight. If one of the two directions is blocked, he goes on in the other one; a door counts as blocked, so that he goes in only when he
     *   walks straight at it. If both are blocked, he stands.
     * - Side effects: none. The stick's mix is made by the host (LiveHost): the game gets an arrow key for each step, with the other direction beside it (`host.diagonal`), and the log has both.
     * - Takes effect: at once.
     */
    get town_diagonals(): boolean {
        return on.has("town_diagonals");
    },
    /**
     * **Mouse: a click on a bar sets its value.**
     * - Off (original): in Assign Crew, Rations and Options > Settings only the buttons beside a bar change it; the bar itself does nothing. (On the number pad the bar takes clicks.)
     * - On: the value becomes what the pointer points at on the bar, and while the button is held it follows the pointer, also beyond the ends, until it is released. It goes there as so many
     *   presses of less or more, so the rules stay the original's: in Assign Crew helm, lookout and combat still add up to 100, a step for helm takes from lookout first, and it stops where
     *   the buttons would stop. A short bar has 50 pixels for 100 %, so a click reaches every second percent; the buttons give the single steps. A finger on a touch screen does the same.
     * - Side effects: none. Each step is chosen in the picker as a press of the button would be, with its look at the random numbers.
     * - Takes effect: the next time such a window opens.
     */
    get click_on_bars(): boolean {
        return on.has("click_on_bars");
    },
    /**
     * **Keyboard: looking around.**
     * - Off (original): the view shows what is around the hero, in a town 24 x 24 of the 96 x 96 tiles, in a battle 13 x 12 of the 52 x 48 hexes around the flagship.
     * - On: Shift with the arrow keys (in the street also with W A S D, with `more_shortcuts`; in a battle they are letters) and the gamepad's right stick move the view, a tile or a hex at a time, the stick as fast as it is pushed, up to the
     *   edges of the map; the game stands still meanwhile. In a town the view stays there when they are let go, only so far back that the hero is as far from its edges as walking keeps him
     *   (4 tiles), and he walks on from there. In a battle (in the menu of the flagship's turn and wherever a hex or a ship is chosen) it goes back when they are let go, and everything is as before:
     *   which part of the map is in view decides about random numbers and captures. Not at sea, for now.
     * - Side effects: in a town the view is the game's own (g.town_view_x and _y), so the people in the streets can do something else than without it. The host makes a step of the view for
     *   each tile as inputs of their own, `{ look }`, which go into the log; LiveHost.look. Where it waits, the game tells the page which keys look with Shift (host.looksHere), so that elsewhere
     *   Shift with them is what it always was, e.g. a capital W in a name.
     * - Takes effect: at once.
     */
    get look_around(): boolean {
        return on.has("look_around");
    },
    /**
     * **Bug fix: NO in a story makes it forget things.**
     * - Off (original): the answer to a question is kept as a flag of the story. After NO, up to seven other flags are cleared, too. That matters in one place: if Joao
     *   refuses to make Enrico his bookkeeper in the first chapter, the church in Lisbon offers him its 1,000 gold once more, and the Item Shop gives him a second rapier,
     *   which takes the place of the second item that he carries.
     * - On: only the answer is kept, and he gets both only once.
     * - Side effects: none.
     * - Takes effect: with the next question. What has been forgotten before stays forgotten.
     */
    get snr_e9_flag_clear(): boolean {
        return on.has("snr_e9_flag_clear");
    },
    /**
     * **Convenience: half of the fame is never lost without a warning, and the adventure fame not at all.**
     * - Off (original): who refuses a mission of his ruler, or gives one up, loses half of his fame of all three kinds; so does Ernst when Mercator finds that he has signed with another cartographer, and
     *   Pietro when the Duchess finds that he has signed with another collector. Nobody tells the player before. A game has about 48,600 points of adventure fame in all, and the last
     *   chapters of Joao, Ernst and Pietro want 40,000: with more than about 17,000 points, losing half of them once can lock the player out of the rest of the story.
     * - On: the adventure fame stays. The first mate says what would be left of the trade and piracy fame, and asks YES or NO: after a mission is refused, after one is given up, and before the other
     *   contract is signed. After NO the ruler asks again whether the hero takes the mission; a mission goes on; the contract isn't signed. With less than 1,000 of both kinds nobody asks.
     * - Side effects: none. A mate with a random face, for a hero without any, takes random numbers.
     * - Takes effect: at once. A contract that Ernst or Pietro has broken before costs half of the trade and piracy fame at the next visit.
     */
    get halved_fame(): boolean {
        return on.has("halved_fame");
    },
    /**
     * **Bug fix: negative amounts of gold in stories.**
     * - Off (original): a story that takes a negative amount of gold takes all that the hero has.
     * - On: he gets that amount.
     * - Side effects: none. No story of the game does this: it's for stories of our own.
     * - Takes effect: at once.
     */
    get snr_e7_negative_gold(): boolean {
        return on.has("snr_e7_negative_gold");
    },
    /**
     * **Convenience: the Port Map and the Chart can be scrolled.**
     * - Off (original): the Port Map shows the part of the town around the hero, the Chart the place that was chosen, and any key closes the map.
     * - On: the arrows, and 8 4 6 2 on the number pad, move the Port Map by a quarter of the screen and the map of a place by half of it. At the
     *   edge of the town, and in the far north and south, they do nothing; from east to west the world goes around. Any other key closes the map. Treasure maps stay as they are.
     *   With a mouse, the pointer stays on the screen: near a side of the map it is the arrow of the streets, and a click scrolls there, again and again while the button is held. A click in the
     *   middle, or the right button, closes the map.
     * - Side effects: none. What the hero doesn't know stays covered.
     * - Takes effect: the next time a map is opened.
     */
    get map_scroll(): boolean {
        return on.has("map_scroll");
    },
    /**
     * **Bug fix: a port as the destination, on any of its tiles.**
     * - Off (original): key 5 at sea sends the fleet beside a port only if the cursor is on the port's upper left tile. On one of its other three tiles the destination is that tile of land,
     *   and the fleet sails towards it until the coast stops it; nobody asks about the port.
     * - On: any of the four tiles of a port is the port.
     * - Side effects: none.
     * - Takes effect: with the next destination.
     */
    get port_destination_tiles(): boolean {
        return on.has("port_destination_tiles");
    },
    /**
     * **Convenience: a village as the destination.**
     * - Off (original): key 5 at sea sends the fleet to the water beside a port, and there the mate asks about the port. A village is just a tile: the fleet sails towards it as far
     *   as it can, and the player has to go ashore himself.
     * - On: a village that the hero has seen is like a port: the fleet sails to the water beside it, and when it gets there the mate asks whether the party should land at the village.
     *   YES: its menu. NO: the choice of a destination comes, as after a port. After the visit the fleet lies at anchor.
     * - Side effects: none. A village that is beside the fleet when it arrives at any destination is asked about, as a port is; not if a port is beside it, too.
     * - Takes effect: with the next destination, and at the next arrival.
     */
    get village_destination(): boolean {
        return on.has("village_destination");
    },
    /**
     * **Convenience: the names of the ports on the chart.**
     * - Off (original): the map of a place in Info > Chart shows the ports without their names.
     * - On: each port that the hero knows has its name there, in a frame like the buildings on the Port Map: below the port if there is room, or above, right or left of it, so that
     *   names don't cover each other or other ports. One that has room nowhere has no name. Not on treasure maps, and not on the overview of the world.
     * - Side effects: none. Only known ports, so nothing is given away.
     * - Takes effect: the next time the map of a place is drawn.
     */
    get chart_port_names(): boolean {
        return on.has("chart_port_names");
    },
    /**
     * **Convenience: jobs in the journal.**
     * - Off (original): Info > Journal could show the jobs of the Guild and the missions of a ruler (MESSAGE.DAT 1106 to 1125), but the game never writes them.
     * - On: when the hero has agreed to a job, with everything that the person has said (goods, amount, port, months), it is written into the journal; for some jobs that is in the
     *   Market or the bank of Venice, not in the Guild. How it ended is written too: done, late, failed, turned down or given up, or the money spent. Missions of a ruler likewise. While a job
     *   goes on, its entry stays in the journal, and the next oldest one goes when it's full. The letter of a ruler names the ruler; the original would show "Did you know that ...".
     * - Side effects: none besides the journal, which is saved with the game; the DOS game shows the entries, too, except the ruler of the letter.
     * - Takes effect: with the next job.
     */
    get journal_jobs(): boolean {
        return on.has("journal_jobs");
    },
    /**
     * **Convenience: the ports of Auto Sail by name.**
     * - Off (original): Navigation > Auto Sail lists the known ports by their numbers: region after region, beginning with Lisbon, Seville and Istanbul, the supply ports at the end.
     * - On: in alphabetical order. A letter moves the cursor to the first port that begins with it, the same letter again to the next one, after the last to the first again; the list
     *   scrolls there. A letter that no port begins with does nothing.
     * - Side effects: none.
     * - Takes effect: the next time the list opens.
     */
    get auto_sail_by_name(): boolean {
        return on.has("auto_sail_by_name");
    },
    /**
     * **Convenience: menus remember the last choice.**
     * - Off (original): every menu and list begins at its first item each time it is shown, also when the player comes back to it: he chooses Mate in Gossip, leaves the mate's menu with Esc, and
     *   the cursor is on the first item again.
     * - On: a menu or a list to which he comes back has the cursor on the item that he chose there last, a list also scrolled as it was; the next one if that is grey now. It is forgotten when he
     *   is back in the street, at sea, or at the menu of a turn in a battle: a building begins at its first item each time he comes in. A menu that another item leads to is another menu.
     *   Not for YES / NO, the number pad, and pickers whose cursor the game puts somewhere itself, as for the hexes of a battle. The list of saved games is one place for Save and Load, also the
     *   Load of the title menu: it begins at the slot that was chosen last in either, and that isn't forgotten in the street.
     * - Side effects: none. Nothing is kept in a snapshot, because the street, the sea and the menu of a turn are the only places where one is taken; only the slot of Save and Load is
     *   (slot_memory, ui/menu_memory.ts).
     * - Takes effect: with the next menu.
     */
    get menus_remember(): boolean {
        return on.has("menus_remember");
    },
    /**
     * **Convenience: a question before a figurehead that is no better.**
     * - Off (original): Shipyard > Remodel > Figurehead sells any of them, and the one that the ship had is gone without a word. Only the rank counts at sea, from the Sea Horse (1) to the
     *   Goddess (10): the fleet's average makes storms, calms and fog rarer.
     * - On: if the ship has the chosen one already, or a better one, the Shipyard asks first: "This ship already has the Lion. Buy the Sea Horse all the same?" NO goes back to the list;
     *   YES goes on to the price, as in the original.
     * - Side effects: none.
     * - Takes effect: with the next figurehead.
     */
    get figurehead_question(): boolean {
        return on.has("figurehead_question");
    },
    /**
     * **Convenience: Search shows a discovery again.**
     * - Off (original): in a village, Search finds its discovery once, and then its card is shown. Every later Search there only gets "There is nothing interesting to find here."
     * - On: the card of the discovery comes again (picture, name, kind, value and text), also for a monster, without a fight. Without food the first mate says so first, as in the original.
     * - Side effects: none; nothing is found or fought again.
     * - Takes effect: with the next Search.
     */
    get search_shows_found(): boolean {
        return on.has("search_shows_found");
    },
    /**
     * **Convenience: the number pad begins with a price that somebody has named.**
     * - Off (original): when the hero haggles about a ship, a bookkeeper (if he has one) says first how low the Shipyard will go: exactly with Accounting, else 5 % below to 4 % above.
     *   Then the number pad begins empty, and the player has to type the number.
     * - On: it begins with the number that the bookkeeper has said, or with the most that the hero can pay if that is less. Enter takes it; typing, Left and Right change it. Without a
     *   bookkeeper the pad begins with the last number that one said in this Shipyard for the same price, until the hero leaves it: a ship of the same kind once more, whose captain was
     *   the bookkeeper. Otherwise empty, as in the original. In the Market, after the merchant has named a price for an offer that was too low, the pad begins with that price, which
     *   he accepts.
     * - Side effects: none. The number is what he has said, also when it's a bad guess.
     * - Takes effect: with the next number pad.
     */
    get pad_bookkeeper_offer(): boolean {
        return on.has("pad_bookkeeper_offer");
    },
    /**
     * **Convenience: the number pad begins with what there is now.**
     * - Off (original): the number pad begins empty also where the number is a new amount of something: the sailors of a ship in the Pub (Recruit Crew, Dismiss Crew) and in Crew > Transfer Crew, the goods of a
     *   ship when they are moved between ships, the bunks and the places for guns of a ship in the Shipyard (Remodel > Load Capacity, and a new ship), a mate's wages. Enter at once
     *   makes it 0, or, for the bunks, the least; for the wages, which can't become lower, the pad comes again.
     * - On: it begins with the present number: the sailors on the ship, the goods on board, the bunks and places for guns that the ship has (a new ship: those of its model). Enter keeps
     *   it; typing, Up, Down, Left and Right change it. Dismiss Crew asks nothing when the number stays. The wages begin with the present ones.
     * - Side effects: none.
     * - Takes effect: with the next number pad there.
     */
    get pad_present_amount(): boolean {
        return on.has("pad_present_amount");
    },
    /**
     * **Convenience: the number pad begins with the last bet.**
     * - Off (original): at Dice and Black Jack in the Pub the number pad for "Place yer bet (10-500)" begins empty in every round.
     * - On: from the second round on it begins with the last bet (at Dice the one that was agreed after the other player's proposal), or with the most that the hero can bet
     *   now if that is less. Enter takes it; typing, Up, Down, Left and Right change it. The first round begins empty, as in the original.
     * - Side effects: none. The bet is forgotten when the hero sits down at a table; nothing of it is in the game's memory.
     * - Takes effect: with the next round.
     */
    get pad_last_bet(): boolean {
        return on.has("pad_last_bet");
    },
    /**
     * **Convenience: new captains are mates without a job.**
     * - Off (original): the player never chooses who commands a new ship. The game takes the first mate in the list who isn't a captain yet, also the first mate, the bookkeeper or the
     *   chief navigator, whose job is empty afterwards: the bookkeeper of a hero who has bought a ship says no price for the next one.
     * - On: the first mate who has no job of his own, if there is one; only else, as in the original. The hero himself still takes a ship if he commands none. For ships from the
     *   Shipyard, taken in a battle, out of the docks, and given by a story.
     * - Side effects: other mates command the ships than in the original, and that changes how they sail and fight; no random numbers.
     * - Takes effect: with the next ship.
     */
    get captains_without_jobs(): boolean {
        return on.has("captains_without_jobs");
    },
    /**
     * **Convenience: the hero's items by name.**
     * - Off (original): Info > Items lists them in the order in which he got them, with a star for those that he wears.
     * - On: in alphabetical order, the same item twice in its order. Also where he sells items in the Item Shop, chooses a present for a waitress, and a treasure map at a
     *   cartographer's; not the goods of a shop.
     * - Side effects: none; only the list is in another order, the inventory and the saved game stay the same.
     * - Takes effect: the next time a list of his items opens.
     */
    get items_sorted(): boolean {
        return on.has("items_sorted");
    },
    /**
     * **Format: a 24-hour clock.** On the page it is at first as the browser's locale has it (src/shell/locale.ts).
     * - Off (original): the panel left of a town says " 8:00 A.M" and " 8:00 P.M", the Pocket Watch "8:00 AM" (and, with its own mistakes, "PM" from 8 o'clock in the morning on).
     * - On: "08:00" and "20:00", in both places. The Pocket Watch's minutes stay as they are (see `pocket_watch_time`); in a battle the time is in 24 hours already.
     * - Side effects: none.
     * - Takes effect: the next time the panel or the watch shows the time.
     */
    get clock_24h(): boolean {
        return on.has("clock_24h");
    },
    /**
     * **Format: dates as day.month.year.** On the page it is at first as the browser's locale has it (src/shell/locale.ts).
     * - Off (original): the journal writes the date of each entry as month/day/year: " 5/17/1522".
     * - On: "17.05.1522". Dates with the name of the month ("May.17", "May. 17 1522", "May/17/1522", "on Jul 5, 1522") stay as they are.
     * - Side effects: none.
     * - Takes effect: the next time the journal is shown.
     */
    get date_dmy(): boolean {
        return on.has("date_dmy");
    },
    /**
     * **Convenience: how much of the world is charted.**
     * - Off (original): when the hero reports to a cartographer, he pays for the areas charted since the last report, and says nothing about the whole.
     * - On: after the payment, and also when there is nothing new, he says "You have now charted 23% of the world.": the known areas in percent of the 3,300 with which he completes
     *   the chart (the chart has 4,050, many of them land), rounded down; 100 % only once he has completed it, so 99 % when the hero knows that many areas but has none to
     *   report, which he needs for that.
     * - Side effects: none.
     * - Takes effect: with the next report.
     */
    get charted_share(): boolean {
        return on.has("charted_share");
    },
    /**
     * **Convenience: the enemy's numbers in colours of their own.**
     * - Off (original): on the map of a battle the number in the corner of a ship is white on the flagship of each side and blue on all other ships, the enemy's as the hero's.
     * - On: the ships of the enemy and of who helps him have red numbers, their flagship a yellow one; the hero's side as before.
     * - Side effects: none; only drawing.
     * - Takes effect: the next time a ship is drawn.
     */
    get enemy_number_colors(): boolean {
        return on.has("enemy_number_colors");
    },
    /**
     * **Convenience: ships without fighters begin a battle with Escape.**
     * - Off (original): every ship of the hero begins a battle with the order Attack, also one on which Crew shows nobody for combat (all at the helm and on lookout), which can
     *   neither board nor defend itself.
     * - On: such a ship begins with Escape; Method and Target stay. Not the flagship, which the player sails; not the ships of who helps him. "Nobody for combat" is what Crew
     *   shows, so it depends on `crew_split_rounding`, not on `combat_share`. The player can still change the orders with Order.
     * - Side effects: the random numbers are the same, so a battle goes as in the original until such a ship moves.
     * - Takes effect: with the next battle.
     */
    get escape_without_fighters(): boolean {
        return on.has("escape_without_fighters");
    },
    /**
     * **Convenience: the panel of a battle shows the ship that gets orders.**
     * - Off (original): the panel beside the map always shows the hero's flagship: name, crew, durability, tacking, power, shots.
     * - On: in Order, while the cursor is on one of the marked ships, the panel shows that ship, and while its orders are changed, that ship; while a target is chosen, the marked enemy ship
     *   under the cursor (without its shots, as Info > Other Ships), else the ship that gets the orders. Afterwards the flagship again. The same while the target of the flagship's own Attack (and
     *   Move) is chosen. With keys, the mouse, and with `battle_course_keys`.
     * - Side effects: none; only the panel is drawn, nothing that the game keeps changes.
     * - Takes effect: the next time the cursor moves in Order or Attack.
     */
    get panel_shows_ship(): boolean {
        return on.has("panel_shows_ship");
    },
    /**
     * **Picture: the heroes' own pictures in a duel.**
     * - Off (original): every opponent in a duel is drawn as the same captain (IAE1.LZW), also one of the six heroes, e.g. Catalina when Joao boards her flagship. Only the
     *   player's hero has pictures of his own (IAP1 to IAP6.LZW).
     * - On: an opponent who is one of the other five heroes is drawn with his or her own pictures, turned round to face the hero; the sword is then in the other hand. In every duel:
     *   in a battle and in the stories.
     * - Side effects: none; only the pictures change. (Such an opponent's weapon is unpacked further back in the memory of the map's tiles, which a duel uses anyway: the heroes'
     *   pictures are bigger.)
     * - Takes effect: with the next duel.
     */
    get duel_hero_pictures(): boolean {
        return on.has("duel_hero_pictures");
    },
    /**
     * **Picture: the land in more detail.** Sand in the deserts, grassland beside the forests, and snow in winter (decomp repo, docs/port/deserts.md, grass.md, snow.md).
     * - Off (original): nearly all land is forest and looks the same all year; there is a little sand, and only the first and the last rows of the world have ice.
     * - On: the deserts of the world are sand, with coasts of sand, bare mountains and trees along their rivers (scripts/climate/deserts.ts: outlines of the areas). The Nile has trees all the way,
     *   also where the game itself has sand up to the water. Between forests there is grass in patches (scripts/climate/grass.ts: how much of the land in each area): meadow, dry grass like in the
     *   savanna, and steppe; the far north has no trees. The closer view of the world map and the treasure maps show deserts and grass, too. In the view at sea, trees, coasts, mountains and villages
     *   are drawn with a little snow or white altogether, and rivers frozen, where it is cold enough on this day (scripts/climate/points.ts: some 470 places with their usual temperatures; colder at
     *   mountains). The edge of the snow moves a little at each midnight. Land that never thaws, like the inside of Greenland, has the game's own ice. No snow lies on sand or on maps. Around the
     *   sign of a port in open land or in snow lies the ground up to its frame, not the black and blue of the game's tiles; in the forest without snow and on maps the signs stay as they
     *   are, and so do the overview of the world, towns and battles.
     * - Side effects: none; only the picture changes. The map in memory, where ships can go, random numbers and saves are the same. A landing party finds springs in the new deserts as before,
     *   because the game knows only its own.
     * - Takes effect: at once, also when it is switched off: with the next step at sea, and with the next map.
     */
    get detailed_land(): boolean {
        return on.has("detailed_land");
    },
    /**
     * **Picture: ships at sea in eight directions** (decomp repo, docs/port/ship_icons.md).
     * - Off (original): a ship at sea looks as if it sailed north, east, south or west; on a diagonal course like east or west. On its way to a destination a fleet goes a straight line in steps of
     *   these headings, so on a steep course the picture changes back and forth between two of them.
     * - On: diagonal courses have the pictures of the same ships in battles (HDAT.PUT), with a second one made from each. A fleet that sails to a destination, the hero's or another, points to where its
     *   line leads, and turns only when that is clearly another direction; the hero's fleet steered by hand points where it is steered.
     * - Side effects: none; only the picture changes. The headings of the fleets are the same, also in what the game says about them.
     * - Takes effect: at once, with the next step at sea.
     */
    get ship_directions(): boolean {
        return on.has("ship_directions");
    },
    /**
     * **Convenience: the position under the wheel.**
     * - Off (original): a Quadrant, Sextant or Theodolite "cannot be equipped"; only Item > Use says where the fleet is, each time it is used.
     * - On: if the hero himself knows Celestial Navigation (not a mate), Item > Equip puts one of them on, as a fourth kind beside weapon, shield and armour, and takes it off
     *   again. While he wears it, the list of items shows its star, the Item Shop won't buy it, and at sea the latitude and longitude stand under the wheel, in whole steps of
     *   the instrument (5, 2 or 1 degrees, as Use says them). A new reading comes when the fleet leaves a port, when the instrument is put on, and when the fleet is farther
     *   from the place of the last reading than that step; so a Quadrant's changes least often. Nothing in port. Without the skill Equip says that he
     *   needs it.
     * - Side effects: which instrument the hero wears is kept in the save, in bytes that the DOS game never reads (snr_state_t.spare of the shared story), so the DOS game
     *   doesn't know it: there it is an instrument like any other, and it has to be put on again after a save went through the DOS game. The reading is only drawn, in the
     *   black rows below the game's picture: no random numbers, nothing that the game reads.
     * - Takes effect: at once. Switched off, the reading goes away with the next step at sea, and the instrument is no longer worn; switched on again, it is again.
     */
    get wheel_position(): boolean {
        return on.has("wheel_position");
    },
    /**
     * **Convenience: more than 12 lookouts in red.**
     * - Off (original): nothing tells how many sailors on lookout are useful. The fleet sees as far as the ship with the most of them has, at most 12 tiles (twice that
     *   with a Telescope); more see no farther, and they don't fight either.
     * - On: where a ship's sailors on lookout are shown, a number above 12 is red: in Assign Crew, the table of the fleet, the card of Ship Info, the card of the crew in the
     *   Pub and the table of Harbor > Sail. It is the number shown there, so with option crew_split_rounding the one that it shows.
     * - Side effects: none; only the colour of the number.
     * - Takes effect: with the next picture of these.
     */
    get lookouts_shown_red(): boolean {
        return on.has("lookouts_shown_red");
    },
    /**
     * **Convenience: Market Rate on one page.**
     * - Off (original): a table has room for five goods. Spices and Others have six, Food has seven: Enter shows the rest on a second page.
     * - On: the parchment is as long as the table.
     * - Side effects: none.
     * - Takes effect: with the next table.
     */
    get market_rate_one_page(): boolean {
        return on.has("market_rate_one_page");
    },
    /**
     * **Convenience: the bookkeeper names two ports.**
     * - Off (original): Fleet > Log of Goods names the port with the highest price of all that you have visited, even if it is on the other side of the world and pays only a little more.
     * - On: the two best ports, by what you would earn there for all that your ships carry, and how far they are by sea: earnings 40 days away count half. With `market_purse` only what their
     *   Markets can still pay for this month counts, and if the best one can't pay for everything, you are told so. As before the hero says it if he knows Accounting, or else his bookkeeper.
     * - Side effects: none. With `market_purse` the advice is always like this, also when this option is off.
     * - Takes effect: at once.
     */
    get bookkeeper_two_ports(): boolean {
        return on.has("bookkeeper_two_ports");
    },
    /**
     * **Convenience: a Market tells where to buy what a job asks for.**
     * - Off (original): the head trader only names the goods. In the Pub, a waitress may know something about them.
     * - On: while the hero has agreed to buy goods for the Guild's head trader or for his ruler, and hasn't got all of them on board, the keeper of any Market says after the greeting that they are for
     *   sale there, or names the nearest port that sells them now, if the hero has been there and it's at most a week away. Else he only knows the part of the world.
     * - Side effects: none.
     * - Takes effect: with the next visit to a Market.
     */
    get job_goods_hint(): boolean {
        return on.has("job_goods_hint");
    },
    /**
     * **Balance: the world map requires skills.**
     * - Off (original): the areas around the fleet go onto the world map wherever it sails, and it always marks the fleet. Cartography is only needed for a contract with a cartographer,
     *   who pays for the areas charted since that contract.
     * - On: they do only while the hero or his chief navigator knows Cartography. Else they stay gray, with their towns and villages, until the fleet comes there again with the skill.
     *   A new contract doesn't forget what was charted before it, so Report pays for that as well. At sea the map marks
     *   the fleet only while the hero carries a Quadrant, Sextant or Theodolite, and he or his chief navigator knows Celestial Navigation. The instrument
     *   needn't be equipped. Else the map's frame begins where it was last (first in the middle). Item > Use still works with any mate who knows it.
     * - Side effects: only the chart and its counts in the save differ, which the DOS game reads like any others. Auto Sail also finds its way through gray areas where the fleet has been;
     *   after sailing without the skill it may use them a little sooner than in the original, which waits for the next port or village. What was charted before the option was switched on stays, and
     *   counts for a new contract, whoever charted it.
     * - Takes effect: with the next area that the fleet reaches, the next contract, and the next time the world map is opened.
     */
    get charting_needs_cartography(): boolean {
        return on.has("charting_needs_cartography");
    },
    /**
     * **Balance: each of the mates' three jobs is good for one thing.**
     * - Off (original): the first mate takes the fleet to a port by Auto Sail, and learns navigation twice as fast as other mates, like the captains. On the hero's own ship he and the chief navigator help
     *   in battles, and both with the weather. A chief navigator's Navigation Level counts for nothing. Nobody but captains learns from a battle. Negotiation only helps in the Market, and only the
     *   hero's own.
     * - On:
     *   - Chief navigator: Auto Sail needs his Celestial Navigation; the hero's own doesn't count. Only he warns of bad weather, and only his Luck keeps it away beside the hero's. He learns navigation twice as fast,
     *     in place of the first mate. On the hero's own ship his Navigation Level counts if it's higher, but at most `LEVELS_ABOVE` (5) levels above the hero's: for its speed, in storms, and when the
     *     hero flees from attackers.
     *   - First mate: only he helps in battles on the hero's own ship, and he gets the battle experience that the hero gets there. His Luck and Navigation Level count beside the hero's when rats may
     *     come, his Luck for scurvy, and on the hero's own ship his Knowledge for how many sailors die of it.
     *   - Bookkeeper: Negotiation, his or the hero's, lowers the lowest price for a ship by `NEGOTIATION_PERCENT` (5) % of the price. In the Market his counts like the hero's.
     * - Side effects: none in the save; the levels that the mates gain are their own. The hint in the streets that a chief navigator learns quickly is true then, and the one about Auto Sail names him.
     * - Takes effect: at once.
     */
    get mate_jobs(): boolean {
        return on.has("mate_jobs");
    },
    /**
     * **Balance: a head start for a hero who flees.**
     * - Off (original): a fleet from which the hero has fled turns around in one case of three. Else it attacks him again in the next step of the time, if it's still day: often three or four times in a row.
     *   Those of a story, and some others that never give up, always do, also after he has given up.
     * - On: for a day (`HEAD_START`, 72 steps of the time) after he has fled or given up nobody attacks him, and the fleet from which he got away stays where it was if it goes on hunting him. Then it looks
     *   for him again.
     * - Side effects: other random numbers come up. Stories' fleets attack a day later, too.
     * - Takes effect: the next time that the hero flees. What is left of the day is kept in saved games; the DOS game can still load them, and doesn't know of it.
     */
    get flee_head_start(): boolean {
        return on.has("flee_head_start");
    },
    /**
     * **Balance: how well Auto Sail finds its way goes by the navigator.**
     * - Off (original): everybody sails the same way, over a net of navigation points, most of them along the coasts, and only over those where the hero has been. None lie across the Atlantic, so Lisbon to
     *   Havana goes by Greenland and takes three times as long as straight across. Wind and current don't count.
     * - On: whoever sets the course (the first mate, or with `mate_jobs` the chief navigator) is on level 1 to 5 by (Seamanship + Knowledge) / 2 + Navigation Level, of which at most
     *   `PILOT_LEVELS_COUNT` (10) count (`PILOT_LEVELS`). Up to level 3 he sails from port to port, past those that the hero knows, without calling at them; how far apart they can be, and how
     *   wrong he is about which way is shorter, goes by his level. He is wrong in the same way each time. From level 2 on he also follows coasts without ports; from level 4 on he crosses the open sea,
     *   not too far from the ports, and uses the usual winds and the currents; on level 5 there are no limits. Of all ways, also the original's, he takes the quickest, so nobody is slower than in the original. He
     *   only sails where the hero's world map shows the sea, else he says that it shows no way. When the port is chosen he says how many days he expects; the worse he is, the more hopeful. If the
     *   food or the water doesn't last that long, the first mate says so, and the player can stay where he is.
     * - Side effects: after loading a game that was saved at sea, the course is set again from there. The DOS game looks for a way of its own then. A fleet that comes along somewhere else meets others.
     * - Takes effect: with the next Auto Sail; switched off, the fleet goes on over the navigation points.
     */
    get navigator_routes(): boolean {
        return on.has("navigator_routes");
    },
    /**
     * **Balance: the computer's fleets sail.**
     * - Off (original): out of the hero's sight a fleet jumps to its next navigation point once a day, 27 tiles on average, whatever ship and wind. Only within some 24 to 48 tiles around him it sails, and a pursuer whom he
     *   outruns is back at the edge of that piece of the sea at its next turn. Battles between them happen only by day, but each fleet has its turn at the same time each day, most of them at night: so pirates
     *   and the fleets of Portugal and half of Spain never fight out of his sight.
     * - On: they sail along courses of their own, as fast as their ships, their captain and the usual wind allow, in his sight and out of it. Each captain plans like a navigator with `navigator_routes`
     *   (`PILOT_LEVELS`), whether that is on or not, but he knows the whole sea and all ports, and those of merchants have `MERCHANTS_KNOW_MORE` (20) points on top. Whoever follows somebody hears where he is as
     *   in the original. Who goes home sails home: in a new game the original sends each fleet to another port first, and from there it's at home at once. Out of his sight all of them can fight at any time.
     *   **All fleets of the six nations are at sea at once**, not two merchants and one of each other kind, and lie in port a third as long. Each merchant has a port of his own; those with good ships cross the
     *   ocean, always about nine to the Caribbean and three to India (`OCEAN_TRADES`), the others stay in Europe. Two of each nation's war fleets escort merchants, side by side with them; these merchants are rich
     *   (`RICH_GOLD`, `RICH_GOODS`). One or two patrol in front of the nation's ports and help merchants who are hunted, the others hunt as the nation's policy says. Any war fleet goes after a pirate whom it sees
     *   near by, and mostly doesn't catch him (`CHASE`). After some trades or won battles one ship of a fleet gets a step better (`BETTER_SHIP`, `WAYS_UP`).
     *   **The pirates have a home port each** (`PIRATE_HOMES`). They hunt merchants, and a hero with a title, in the waters around it (`PIRATES`), and let them go outside. Nobody hunts a hero without a title, and pirates with
     *   much better ships than his seldom do (`HERO_AS_PREY`). One of the two of Algiers at a time also follows him anywhere, as in the original. A pirate who sees stronger war fleets flees and has lost his prey.
     *   After a robbery or a defeat he stays in port for `LIES_LOW` days (60). A robbed merchant loses a fifth of his gold and goods. Two of Tunis take turns to raid a part of the world without pirates (`RAIDS`).
     * - Side effects: other random numbers come up. Fleets of a story, and whoever the Guild or the ruler wants beaten, go on as in the original. Only a part of what the merchants do counts for a port
     *   (`MERCHANTS_COUNT_IN`) and of the battles for the friendship between two nations (`BATTLES_COUNT_IN`), those with pirates not at all, so that both change about as fast as in the original.
     * - Takes effect: at each fleet's next turn, within a day; after loading a game, too, because the courses aren't in it. What the fleets have to remember is kept with the saved game. The DOS game and the option
     *   switched off go on from wherever the fleets are.
     */
    get livelier_seas(): boolean {
        return on.has("livelier_seas");
    },
    /**
     * **Balance: a Market has only so much gold a month.**
     * - Off (original): it buys whatever the hero brings.
     * - On: each month it has `market_sizes.purse` gold for each point of its Economy (400), and at most `purse_one_kind` of that for goods of one category (200). In Sell Goods the number pad goes up
     *   to what it can still pay for, and Market Rate says how much it still has.
     * - Side effects: a saved game keeps what the Markets have paid this month, behind the ten slots of KOUKAI2.DAT, where the DOS game leaves it alone and knows nothing of it. A slot that the DOS game has
     *   written since then has all Markets as at the beginning of a month.
     * - Takes effect: with the next sale; what the hero has sold this month while it was off counts, too.
     */
    get market_purse(): boolean {
        return on.has("market_purse");
    },
    /**
     * **Balance: the Guild has jobs for the hero that he is.**
     * - Off (original): the head trader of a port near by wants some goods, often sold next door, for 21,000, 25,000 or 40,000 gold by the hero's title. A letter to a port near by brings 700 gold and 50
     *   trade fame, but only after going back to the Guild that gave it. Collect Debt is always for the bank of Venice: 5,000 gold for 5 gold ingots, from the third title on 20,000 for
     *   10, wherever the debtor is. Transport Goods: 50 to 140 lots have to be fetched in another port, and so has the payment of 1,000, 10,000 or 30,000 gold by title; nobody asks for goods that were
     *   sold. Defeat Pirates: one to three fleets of any pirates by title, 10,000 to 30,000 gold and 300 to 1,500 piracy fame. Guilds outside Europe have only letters.
     * - On: how far Transport Goods, Buy Goods, Deliver Letter and Collect Debt take the hero depends on his trade fame or his title (`STEPS` in shared/rules.ts), whichever is more, and on the port's Economy (up to 200, 400, 600, 800, above; a capital counts as
     *   the highest): from a week to a voyage to China. One job in ten is of the next higher level if the port allows it, one in ten of a lower one. Twice the time that the voyage needs, at least a
     *   month.
     *   - The three jobs of a list are always of different kinds, also outside Europe, and a new job is never about the same goods, port or person as the last one that the hero has taken; if possible
     *     not as the two before it either (`port/recent_jobs.ts`).
     *   - Buy Goods: the head trader of this port wants goods that are sold only so far away; how many pieces depends on the room of the fleet. The payment
     *     is their usual price in this port and 140 gold a piece for each month of the voyage there and back (70 on the lowest level), at least 10,000. Trade fame 200 to 2,000. A tenth of the
     *     payment, at least 10,000 but never more than half, is an advance. Who gives up or is too late gives it back; what he doesn't carry comes from his account at the bank, then it is a loan.
     *   - Transport Goods: the head trader of this port loads goods that cost more in the other port, as many as he would ask for in Buy Goods, or as there is room
     *     for. The head trader there pays 5 gold for each lot and each day of the way (3 on the lowest level), at least 5,000, and 100 to 1,000 trade fame. Any goods of the same kind will do. For each
     *     missing lot the hero has to pay its price: when he settles it there, gives up in any Guild (a tenth of his trade fame), or is too late (a fifth, and no payment). From a month after the
     *     deadline on any head trader charges him for all lots that never arrived, and he keeps those that he has on board.
     *   - Deliver Letter: the Guild of the port to which the letter goes pays at once, by the way there: 250, 750, 1,250, 3,000 or 4,000 gold a day, at least 700, and 50 to 500 trade fame; too late:
     *     half the gold and no fame. Job Assignment in any Guild asks whether he wants to give up.
     *   - Collect Debt: a sailor owes the bank 5, 10, 30, 50 or 100 gold ingots. Any bank takes them and pays 1,000, 2,000, 3,000, 6,000 or 8,000 gold for each day
     *     of the voyage to where he was, at least 5,000, and 100 to 1,000 trade fame and as much piracy fame. Three times as long as the voyage needs. In every Pub of his part of the world Treat tells where
     *     he is. The hero's Luck decides whether he pays at once; else he may run to another port, or want a duel. Too late: half the gold and no fame, and a month later it is over. Giving up costs a tenth
     *     of both kinds of fame, after the deadline a fifth, in any Guild or bank. What the hero doesn't carry of the money any more comes from his account. If that
     *     isn't enough either he gets nothing, loses half his trade fame, and has a loan.
     *     From the second level on one debtor in three commands a merchant fleet, from the fourth on every other a merchant or a pirate fleet, if one is so far away. For them half as much gold again and
     *     twice the piracy fame. In a port the hero meets them as the others, at sea with Gossip; whoever loses his fleet to the hero pays.
     *   - Defeat Pirates: one pirate by name, the stronger the more piracy fame the hero has (`STEPS`; trade fame and title don't count): one
     *     of the weaker half, on the first level with only 2 ships left, on the second with 4, then one of the stronger half. Only one who is near, up to 8 days away, those of the stronger half 15; if there
     *     is nobody, one of a lower level, or else there is another kind of job in his place. 10,000, 30,000, 80,000, 150,000 or 250,000 gold and 100 to 1,200 piracy fame in any Guild, for whoever sinks his flagship,
     *     kills its crew, or wins the duel. Twice the time for the way, and a month. As long as the job runs he lies in wait near a port, always at sea; Treat tells in every Pub which one that is. Too late:
     *     half the gold and no fame, and a month later it is over if he still has his fleet. Giving up costs a tenth of the piracy fame, after the deadline a fifth. If somebody else beats him there is
     *     neither a payment nor a penalty.
     * - Side effects: a job taken while it was on goes on after switching it off, and the other way round. A saved game keeps the payment and the last three jobs behind the slots of KOUKAI2.DAT; the DOS game can go on with
     *   such a job, but pays at most 32,767 gold, for a letter, a transport or a pirate only in the port that gave it, and knows only debts of up to 15 gold ingots, for the bank of Venice. There any
     *   pirate counts, and the one who lies in wait near a port stays there also after the job.
     * - Takes effect: the next time that the player looks at the Guild's jobs.
     */
    get guild_jobs(): boolean {
        return on.has("guild_jobs");
    },
    /**
     * **Balance: the missions of the ruler.**
     * - Off (original): one for each title. One time in three, from the second title on, a letter or a treaty; else it goes by the greatest fame. For trade a few goods, which nobody pays, or 2, 5 or 10 more
     *   allied ports; for adventure discoveries, one at each visit and without fame, or a treasure; for piracy a fleet. Whoever refuses or gives up loses half of his fame of all three kinds.
     * - On: the numbers are in shared/rules.ts, the whole rules in the decomp repo, docs/port/royal_missions.md.
     *   - The kind: a letter and a treaty 10 % each, else by the greatest fame, one time in five by another one that is at least a quarter of what the title needs.
     *   - The first refusal in a year costs nothing, and the ruler doesn't look for the hero again before the next month. Any other, and giving up, costs half of the trade and piracy fame, after a
     *     warning as with `halved_fame`; the adventure fame stays.
     *   - It is never about the same goods, the same captain or the same port as his last mission or the last job from a Guild with `guild_jobs`, and if possible not as the two before them
     *     (`port/recent_jobs.ts`).
     *   - Goods as the Guild wants them with `guild_jobs`, by the title that the hero has (`royal_level`), as much as his whole fleet can carry. He brings them in as many parts as he likes and gets half of what
     *     they cost for each part. The Market of the capital stays open.
     *   - 2, 3 or 5 allied ports.
     *   - A letter is in the Guild of a port as far away as the Guild's letters of the level. A treaty has to be read out in such a port, counted from the other ruler's capital, after he has signed it: one of his
     *     own if at least four are so far away. The whole voyage isn't longer than 2.5 times the longest way of the level, but on the highest one.
     *   - Up to Knight discoveries of 50 or 100 points as in the original, but all at one visit, and with the fame that a collector gives. From Baronet on one certain discovery that the hero hasn't found: the
     *     Rumor of a collector's house with which he has a contract says more about it. Whoever sells it there loses the mission.
     *   - A fleet is that of a captain whom the ruler names: as strong as the hero's piracy fame allows, whatever his title (`CAPTAIN_STRENGTH`), and no farther away than the Guild's jobs of that level, of the
     *     nation that the original would choose if it has one like that, else of another one. From level 3 on some are far away on purpose, the more the higher the level (`FAR_PERCENT`).
     *     He waits at sea near a port that the guests of any Pub and the waitress know. Nobody else counts. If somebody else beats him, the ruler names another one. Never one of the six heroes, nor a fleet
     *     that the hero's own story still needs.
     *   - A treasure is as far away as the jobs of the level go, else the next nearer one. The Guild to which the hero is sent is one or two levels nearer, the guest with the map no farther from it than that,
     *     and neither is more than 8 days out of the way (`TREASURE_DETOUR`). It brings 1,000 adventure fame (`TREASURE_FAME`), too.
     *   - With the title for goods comes a Tax Free Permit, for a fleet a Letter of Marque: that of the own nation, or if the hero has it already, or can have the permit for nothing, that of the nation that
     *     likes him best, if it likes him well enough not to seize him in its palace. The permit stays half a year longer than others. If the hero carries too much, the ruler keeps it for him.
     *   - What `discovery_mission_left` and `treasure_search_ends` do belongs to it.
     * - Side effects: a mission taken while it was on goes on after switching it off, and the other way round. A saved game keeps what the ruler wants, and the last free refusal, behind the ten slots of
     *   KOUKAI2.DAT. The DOS game can go on with such a mission: goods without gold for them and with the Market of the capital closed; any discoveries, up to the value of the certain one; a letter
     *   goes straight to the other ruler, and a treaty that he has signed straight home; any fleet of the nation. There a document that the ruler has kept is lost, and the permit ends with the next March
     *   or September.
     * - Takes effect: when the hero enters the next building.
     */
    get royal_missions(): boolean {
        return on.has("royal_missions");
    },
    /**
     * **Balance: a good ship from the ruler for each new title.**
     * - Off (original): the ruler of each nation that likes the hero has some more ships for him each month, at most `min(title x power of the nation / 4000, 10)`, all of a type from Hansa Cog to Brigantine by the same
     *   number. Palace > Ship hands them out one by one: each waits at the Shipyard there, with 90 % of its durability.
     * - On: each title from Squire on brings one ship, eight in a game, whichever ruler he serves (`RULER_SHIPS` in shared/rules.ts). Its tier goes by the title, its type by his greatest fame. If all ships of his fleet
     *   are better, it's of the tier of the worst one, but at most of `RULER_RAISES_TO` (4), and never of a lower tier than the last one that he got. The first of two titles with the same ships has a hull of Beech
     *   (100 % durability), the other one of Copper (120 %). He has to ask for it with Palace > Ship; of several the one for the lowest title comes first. It goes into the dock of the Harbor there, so he needs neither
     *   a mate nor a place in the fleet, and fetches it with Moor. Without room in the dock it goes on waiting. What he hasn't asked for is gone at the end of a month in which his nation likes him less than 70.
     * - Side effects: for which titles a ship still waits is kept behind the ten slots of KOUKAI2.DAT, with the option off, too, so that no title brings a second one; a game saved by the DOS game has forgotten it.
     *   A ship in the dock is in the original's own tables. The ships of the original are counted on every month, but not handed out.
     * - Takes effect: at once. In the middle of a game the present title brings a ship, the ones before it don't. Switched off, the original's ships are there again; those for the titles wait until it's on again.
     */
    get ruler_ships(): boolean {
        return on.has("ruler_ships");
    },
    /**
     * **Balance: whoever owes the bank too much is shut out.**
     * - Off (original): nobody but the bank cares about a debt. It stops growing at 1,000,000 gold, and what a job costs the hero beyond that is forgotten. A ruler who has him arrested takes four fifths
     *   of his gold and of his account, and so of a debt as well.
     * - On: while the hero owes more than twice what the bank lends for his title (10,000 gold x title x title + 1,000), but at least 25,000, or more than 500,000 with any title, no Guild has new jobs for him, and no palace
     *   lets him in. That is 25,000 gold up to the first title, 82,000, 182,000 and 322,000 with the next three. Neither says how much is too much. A job that he has goes on, and the scenes of his own
     *   story at a palace are told all the same. A debt grows up to 3,000,000 gold, and an arrest doesn't lessen it.
     * - Side effects: a debt above 1,000,000 stays when the option is switched off, but doesn't grow. The DOS game cuts it to 1,000,000 at the end of the month.
     * - Takes effect: at once.
     */
    get too_much_debt(): boolean {
        return on.has("too_much_debt");
    },
    /**
     * **Balance: winning ports.**
     * - Off (original): what the hero invests in a port, in its Market or its Shipyard, wins 1 % of support for his nation for each point of its Economy or its Industry in gold. Each time that his
     *   nation gets the port that way, he gets as much trade fame as Economy and Industry together.
     * - On: a port brings its trade fame only the first time, whichever nation he serves then. His nation likes him more each time. And 1 % takes `SUPPORT_COSTS` times as much gold (shared/rules.ts), also
     *   for a pirate, who only takes support away.
     * - Side effects: a saved game keeps which ports have brought him fame behind the ten slots of KOUKAI2.DAT, where the DOS game leaves it alone. Ports that he won while the option was off don't count.
     * - Takes effect: with the next investment.
     */
    get dearer_ports(): boolean {
        return on.has("dearer_ports");
    },
    /**
     * **Balance: bigger ships must be earned.**
     * - Off (original): whoever has the gold buys any ship that the Shipyard has or can build.
     * - On: each type of ship has a step from 1 to 5 on up to three tracks: trade, war, adventure (`SHIPS` in shared/rules.ts). A Shipyard sells it, new or used, only to a hero who has reached its step on
     *   one of them, or who has its title. His own step is the higher of two (`STEPS`): by the fame of the track, and by his own Navigation Level, for war his Battle Level. One step more, but never two: in a
     *   port into whose Shipyard he has put enough gold in all, the more the higher the step (`PATRON_GOLD`); for war in every port of a nation whose Letter of Marque he has with him. For the other ships the
     *   shipwright only says, after his praise, for what kind of people he keeps them, and the list comes again.
     * - Side effects: a saved game keeps the gold put into Shipyards behind the ten slots of KOUKAI2.DAT, where the DOS game leaves it alone; what was invested while the option was off doesn't count. The ships
     *   that the hero has, one that is being built already, and those from a ruler, a story or a battle don't need any step.
     * - Takes effect: at the next ship that he wants to buy.
     */
    get earned_ships(): boolean {
        return on.has("earned_ships");
    },
    /**
     * **Experiment: a Market has only so much of each of its goods a month.**
     * - Off (original): as much as the hero can pay and carry.
     * - On: each month `market_sizes.stock` pieces for each point of its Economy, or pieces worth `stock_in_gold` gold for each point. In Buy Goods the number pad goes up to what is left, and what is
     *   sold out isn't in the table.
     * - Side effects: none. A saved game doesn't have it yet: after loading, all stocks are full again.
     * - Takes effect: with the next purchase. Not shown to the player.
     */
    get market_stock(): boolean {
        return on.has("market_stock");
    },
    /**
     * **Experiment: a price level for what a Market sells, and another one for what it buys.**
     * - Off (original): one level for both. Selling Art lowers what Carpets cost, so a loop with goods of one category both ways never wears out.
     * - On: purchases raise the one, sales lower the other, also those of other fleets; both go back at the month's end by the same number. The level that Market Rate names, the port's average and
     *   whatever goes by that (the Shipyard, supplies) are the ones for what it sells.
     * - Side effects: none, and no other random numbers. A saved game doesn't have it yet: after loading, both levels are the one for what the Market sells.
     * - Takes effect: with the next purchase or sale. Not shown to the player.
     */
    get market_two_levels(): boolean {
        return on.has("market_two_levels");
    },
    /**
     * **Bug fix: a new ship when all 40 places for ships are taken.**
     * - Off (original): the Shipyard means to take one of the ships in the fleet in part payment then, but it looks at what the last list has left in
     *   memory. So it nearly always says that you can only have 30 ships in the docks. If it does take one, e.g. after a look at the used ships, the new
     *   ship overwrites the name and size of another one, the captain of the old ship is never free again, and a used ship that you buy before the
     *   new one is ready damages the data of the ports.
     * - On: you choose which ship it takes, and another flagship if it's yours. The new ship is built in its place, and its captain is free again.
     * - Side effects: none.
     * - Takes effect: the next time you order a ship.
     */
    get new_ship_full_slots(): boolean {
        return on.has("new_ship_full_slots");
    },
    /**
     * **Bug fix: Esc while you haggle about a ship.**
     * - Off (original): if you say NO to the price and then press Esc at the number pad, you buy the ship for the whole price.
     * - On: you don't buy it, as in the Market.
     * - Side effects: none.
     * - Takes effect: at once.
     */
    get ship_haggle_esc(): boolean {
        return on.has("ship_haggle_esc");
    },
    /**
     * **Bug fix: guns of a ship that the Shipyard takes in part payment.**
     * - Off (original): the new ship gets the guns of the old one, but they are of the kind "None" then: weightless, and of no use in a battle.
     * - On: they stay what they were, e.g. Culverins.
     * - Side effects: none.
     * - Takes effect: with the next ship that you buy. Guns that are "None" already stay so.
     */
    get trade_in_guns(): boolean {
        return on.has("trade_in_guns");
    },
    /**
     * **Bug fix: ships that get lost because others are gone.**
     * - Off (original): the game has room for the names and sizes of 40 ships. A ship that is taken in part payment, and one that vanishes at sea ("one of the ships had vanished"), keeps its room for good.
     *   After some 30 of them, or fewer with many ships in the docks, the next ship that you get overwrites another one of yours.
     * - On: the room is free again at once.
     * - Side effects: none.
     * - Takes effect: with the next ship that you give in part payment or that vanishes. What has been lost before stays lost.
     */
    get trade_in_record(): boolean {
        return on.has("trade_in_record");
    },
    /**
     * **Bug fix: giving a ship in exchange when a new one is ready.**
     * - Off (original): the sailors, guns and cargo of the old ship are gone with it, though for a used ship you keep them. And if there is a gap in
     *   the list of your ships in docks, the Shipyard sells another ship, one that you have in a dock somewhere, and the old one is lost in its place.
     * - On: the new ship takes over sailors, guns and cargo, as much as there is room for; you can share out the rest of the cargo. The right ship is sold.
     * - Side effects: none.
     * - Takes effect: with the next ship that is ready.
     */
    get trade_in_delivery(): boolean {
        return on.has("trade_in_delivery");
    },
    /**
     * **Bug fix: the place of a ship that waits for the hero.**
     * - Off (original): a ship that waits in a Shipyard, e.g. one from the hero's ruler, already has its place in the fleet, but isn't counted there. With nine others, Moor > Commission puts a ship
     *   from the dock into its place: the ruler's ship ends up in a dock without being the hero's, and the Shipyard later hands over his flagship a second time. A captured ship, a ship from the ruler
     *   or one that was ordered with a full fleet can come behind the tenth place, over a ship in a dock.
     * - On: such a ship counts. Moor > Commission says that there is no place left, a captured ship can only be taken as long as there is one, and the Shipyard asks for another ship in part payment.
     *   A ship that had already lost its place is found by the Shipyard in which it was waiting; if it's no longer there, he can order another one.
     * - Side effects: none.
     * - Takes effect: at once.
     */
    get gift_ship_place(): boolean {
        return on.has("gift_ship_place");
    },
    /**
     * **Bug fix: giving a supply port a new name.**
     * - Off (original): after Esc the hero doesn't only keep the old name, he also leaves the harbor. The same happens after Enter without a name, and on a PC with a mouse always, after a
     *   new name too.
     * - On: he is in the harbor's menu again.
     * - Side effects: none.
     * - Takes effect: at once.
     */
    get rename_port_esc(): boolean {
        return on.has("rename_port_esc");
    },
    /**
     * **Bug fix: ties in the dice game of the Pub.**
     * - Off (original): the player loses his bet when all three have nothing or the same pair, and when all three have three or four of a kind and the second
     *   opponent's are the same as his.
     * - On: he gets his bet back if all three have the same, and half as much more if he ties with one opponent and beats the other. With two pairs each, the
     *   right opponent speaks and throws first in the next round.
     * - Side effects: none.
     * - Takes effect: with the next result.
     */
    get dice_ties(): boolean {
        return on.has("dice_ties");
    },
    /**
     * **Bug fix: a pixel of the cards that changes when you play dice.**
     * - Off (original): each time you finish holding dice with Esc, one pixel in the picture for spades changes its colour, until the next time. You see it in Black
     *   Jack, if you play that afterwards without leaving the table.
     * - On: the picture stays as it is.
     * - Side effects: none.
     * - Takes effect: at once. A pixel that has changed already stays until you leave the table.
     */
    get dice_esc_pixel(): boolean {
        return on.has("dice_esc_pixel");
    },
    /**
     * **Bug fix: the price of a lesson.**
     * - Off (original): the lessons in Cartography, Celestial Navigation and Gunnery are meant to be cheaper the more Charm the hero has: 60,000 gold up to a Charm
     *   of 59, 43,800 with 100. But with a Charm from 5 to 49 they cost less than that, e.g. 4,464 from 45 to 49.
     * - On: they cost 60,000 up to a Charm of 59.
     * - Side effects: without Charm, the hero has to save much longer for a lesson.
     * - Takes effect: the next time a teacher names the price.
     */
    get lesson_price_wrap(): boolean {
        return on.has("lesson_price_wrap");
    },
    /**
     * **Bug fix: the fine of a hostile ruler.**
     * - Off (original): the ruler takes 4/5 of the hero's gold, but if he has more than 536,870,911, he gets some hundred millions instead. And when his debt in the
     *   bank gets smaller in the same way, it can turn into a small credit: of a debt of 950 not 190 is left, but 66 gold in his account.
     * - On: it's always 4/5 of both.
     * - Side effects: none.
     * - Takes effect: with the next arrest.
     */
    get arrest_fine(): boolean {
        return on.has("arrest_fine");
    },
    /**
     * **Bug fix: false rumours of the collectors.**
     * - Off (original): the wrong position that a collector gives for a village, because the hero has no luck, is always in the south, up to 80 degrees. So one can often
     *   tell that it's wrong.
     * - On: it's anywhere between 50 degrees in the south and 80 in the north, as it was obviously meant.
     * - Side effects: none.
     * - Takes effect: with the next rumour.
     */
    get false_rumor_south(): boolean {
        return on.has("false_rumor_south");
    },
    /**
     * **Bug fix: mates who are badly paid.**
     * - Off (original): every month a mate becomes less loyal if his wages and your Leadership are below what he thinks he is worth. But if that would be less than
     *   nothing, he is as loyal as can be, and stays so for good.
     * - On: then he isn't loyal at all.
     * - Side effects: you have to pay your mates better, or they leave.
     * - Takes effect: at the end of the month. Who has 100 already keeps it.
     */
    get wage_loyalty_wrap(): boolean {
        return on.has("wage_loyalty_wrap");
    },
    /**
     * **Bug fix: a whole crew that dies of hunger although it is well.**
     * - Off (original): when a ship has no food or water of its own, its crew lives on the supplies of another one. If the crew of that other ship is ill, sailors
     *   of the first one die; and if these are well, it's all of them at once.
     * - On: nobody dies on a ship whose crew is well.
     * - Side effects: none.
     * - Takes effect: with the next midnight at sea.
     */
    get crew_loss_negative(): boolean {
        return on.has("crew_loss_negative");
    },
    /**
     * **Bug fix: how fast other fleets sail in View.**
     * - Off (original): View takes the strength of the wind for its direction and the other way round, and the same for the current. So it shows a wrong speed, and with a wind
     *   towards the north every fleet "is at anchor".
     * - On: the speed at which the fleet really sails now.
     * - Side effects: none.
     * - Takes effect: with the next fleet that the player looks at.
     */
    get view_speed(): boolean {
        return on.has("view_speed");
    },
    /**
     * **Bug fix: plundering a village with little Charm.**
     * - Off (original): plundering takes 2 points of Charm. Charm of 50 stays, and 51 becomes 50, but whoever has less than 50 loses 2 as well; and with 0 or 1 the hero has
     *   254 or 255 afterwards.
     * - On: Charm of 50 and less stays as it is.
     * - Side effects: none.
     * - Takes effect: with the next village that he plunders.
     */
    get shore_plunder_charm(): boolean {
        return on.has("shore_plunder_charm");
    },
    /**
     * **Bug fix: the place ashore after a look at a discovery.**
     * - Off (original): while a party waits ashore, a card in Info > Discovery changes where it is: Go Ashore then leads into the village of that discovery, wherever that is.
     * - On: the party stays where it is.
     * - Side effects: none.
     * - Takes effect: with the next card.
     */
    get ashore_after_card(): boolean {
        return on.has("ashore_after_card");
    },
    /**
     * **Bug fix: wind and storms after a saved or loaded game, or a night in the Lodge.**
     * - Off (original): wind and weather change every four hours, and that often a storm damages the ships. But on a day that doesn't begin at midnight, because the game was saved or loaded or the
     *   hero has slept in the Lodge, all this happens every 20 minutes until midnight: bad weather comes sooner, and a storm does its damage 12 times as often.
     * - On: always every four hours.
     * - Side effects: other random numbers come up on such days.
     * - Takes effect: at once.
     */
    get wind_reroll_every_tick(): boolean {
        return on.has("wind_reroll_every_tick");
    },
    /**
     * **Bug fix: which ship is missing.**
     * - Off (original): in some areas of the sea a ship can get lost. The mate then often names another one: the game takes the ship's place in the fleet for its
     *   number, and these are only the same as long as no ship was sold or moved.
     * - On: he names the ship that is missing.
     * - Side effects: none.
     * - Takes effect: the next time a ship gets lost.
     */
    get missing_ship_name(): boolean {
        return on.has("missing_ship_name");
    },
    /**
     * **Bug fix: a pirate with a Tax Free Permit.**
     * - Off (original): the game looks for the letter of marque of the hero's nation by its number. Pirates have none, but their number is that of Portugal's Tax Free Permit: a pirate who carries one is
     *   treated like somebody with a letter, so after a battle the enemy's nation likes him less, or more, than it should.
     * - On: pirates have no letter of marque.
     * - Side effects: none.
     * - Takes effect: at the end of the next battle.
     */
    get permit_as_marque(): boolean {
        return on.has("permit_as_marque");
    },
    /**
     * **Bug fix: a duel that beats your ally.**
     * - Off (original): when you win a duel against the enemy's commodore, every other fleet in the battle is gone as well: that of the commodore who helped him, and also that of the one who helped you.
     * - On: only the fleet of the one whom you have beaten. The others lose theirs if their flagships are lost, as after other battles.
     * - Side effects: the random numbers are others after such a battle.
     * - Takes effect: at the end of the next battle.
     */
    get duel_beats_all(): boolean {
        return on.has("duel_beats_all");
    },
    /**
     * **Bug fix: heavy armour that wards off everything.**
     * - Off (original): armour makes it less likely that a strike is warded off in a duel, but when that chance falls below zero, the game takes it for a very large one. In Crusader Armor nobody can hit you
     *   when you Parry after a Slash or a Strike, or Block after a Strike; in Errol's Plate when you Parry after a Strike.
     * - On: a chance below zero is none. Heavy armour still makes every hit weaker.
     * - Side effects: duels in heavy armour become harder. Your opponents never wear one that is heavy enough.
     * - Takes effect: with the next strike.
     */
    get duel_armour_wrap(): boolean {
        return on.has("duel_armour_wrap");
    },
    /**
     * **Bug fix: two armours at once.**
     * - Off (original): in a duel the armours that count as worn are added up. The game lets you wear only one, and you can't sell it or give it away while you do. But if Joao has no place left for what a
     *   friend brings him in Massawa, it comes in place of his last item, and if that is the armour that he wears, it still counts as worn when he buys it again. With more than 100 together a strike that
     *   hits him takes 50 points and more in place of about 10.
     * - On: only the best one protects you.
     * - Side effects: none.
     * - Takes effect: with the next duel.
     */
    get duel_armour_sum(): boolean {
        return on.has("duel_armour_sum");
    },
    /**
     * **Bug fix: a duel against the commodore who helps the enemy.**
     * - Off (original): when you challenge him and lose, nothing happens to you, and his ship has no crew any more, as if you had won.
     * - On: you have lost the battle, as against the enemy's own commodore. If you win, his ship loses its crew as before.
     * - Side effects: the game can be over where it went on before.
     * - Takes effect: at the end of the next duel.
     */
    get duel_helper_free(): boolean {
        return on.has("duel_helper_free");
    },
    /**
     * **Bug fix: Plan takes away orders.**
     * - Off (original): when you leave Plan, all three settings that you see there go to every other ship, also if you haven't touched them. They begin with "Defend", which also means "Escape" in the orders of a
     *   ship. So if you only look at Plan and press Esc, none of your ships attacks any more.
     * - On: only those that you have chosen there go to the ships, also if you have changed one and changed it back. The rest of their orders stays.
     * - Side effects: your ships fight more.
     * - Takes effect: the next time you leave Plan.
     */
    get plan_changes_orders(): boolean {
        return on.has("plan_changes_orders");
    },
    /**
     * **Bug fix: a step of a course that you take back.**
     * - Off (original): when you plot a course in a battle and choose the hex where it ends, the last step is taken back. But if you then follow the course without another step in its place, the ship sails that step
     *   nevertheless. The key Down of "The arrow keys sail and aim in battles" doesn't have this mistake.
     * - On: the ship sails the course that you see.
     * - Side effects: none.
     * - Takes effect: with the next step that is taken back.
     */
    get course_step_back(): boolean {
        return on.has("course_step_back");
    },
    /**
     * **Bug fix: choosing a ship where another one was lost.**
     * - Off (original): if an enemy's ship sinks or leaves, and later another one is in the same place, then in Order the target can be the ship that is lost: yours sails to where it was and waits. And Info shows the
     *   card of a ship that has left.
     * - On: it's always the ship that you see.
     * - Side effects: none.
     * - Takes effect: the next time you choose a ship.
     */
    get order_lost_ship(): boolean {
        return on.has("order_lost_ship");
    },
    /**
     * **Bug fix: a ship that loses its last sailors when it boards.**
     * - Off (original): only the ship that is attacked becomes a wreck when nobody is left on it. One that attacks and loses its last sailors stays on the map as a ship, and ships that have the order to attack it go
     *   on sailing after it, although nobody can attack it.
     * - On: it becomes a wreck like any other, and the orders to attack it end.
     * - Side effects: none. Nobody gets experience for it.
     * - Takes effect: with the next ship that boards another one.
     */
    get boarder_without_crew(): boolean {
        return on.has("boarder_without_crew");
    },
    /**
     * **Bug fix: where ships flee to.**
     * - Off (original): a ship that flees and can't reach the edge of the map yet makes for the nearest corner or middle of a side, and leaves out those that are land. But it looks for the land in the wrong place,
     *   with column and row confused: so it can make for a shore, always at the right edge, or leave out open sea.
     * - On: it looks at the place itself.
     * - Side effects: ships that flee get away more often on a coast.
     * - Takes effect: with the next ship that flees.
     */
    get flee_right_edge(): boolean {
        return on.has("flee_right_edge");
    },
    /**
     * **Bug fix: the shots of pirates.**
     * - Off (original): the game gives merchants fewer shots for their guns, and recognizes them by the last digit of their number. So four of the ten pirates, too, have only up to a fifth of the guns that their ships can
     *   have, as shots, and can have none at all. The others have up to twice that, at least a fifth.
     * - On: all pirates have as many as war fleets.
     * - Side effects: these four are harder to beat.
     * - Takes effect: with the next battle.
     */
    get pirate_shot_setup(): boolean {
        return on.has("pirate_shot_setup");
    },
    /**
     * **Bug fix: a flagship without a crew.**
     * - Off (original): the flagship of an enemy's fleet is the ship with the highest durability when new, also if nobody is left on it after an earlier battle. Then you win as soon as one ship has had its turn.
     * - On: it is the best one of those that have a crew.
     * - Side effects: a fleet that you have fought before is harder to beat.
     * - Takes effect: with the next battle.
     */
    get crewless_flagship(): boolean {
        return on.has("crewless_flagship");
    },
    /**
     * **Bug fix: how many sailors fight.**
     * - Off (original): those who are neither at the helm nor on lookout should fight, as Crew shows it. But the game looks for the share on lookout in the wrong place, and usually finds 0 there: so the lookouts fight as
     *   well. With more than 50 % at the helm it can be a letter out of the name of one of your ships; then more sailors fight than there are, up to 255 %.
     * - On: the share that Crew shows.
     * - Side effects: battles are harder. With the usual 50 % at the helm and 25 % on lookout, half as many fight as before; now it's worth while to send the lookouts to the guns before a battle.
     * - Takes effect: with the next battle.
     */
    get combat_share(): boolean {
        return on.has("combat_share");
    },
    /**
     * **Bug fix: what a war fleet takes when you surrender.**
     * - Off (original): "According to our law, we'll take away 2/3 of your gold and cargo", but they take only a third and leave you two thirds.
     * - On: they take two thirds.
     * - Side effects: surrendering costs you more.
     * - Takes effect: the next time you surrender.
     */
    get surrender_share(): boolean {
        return on.has("surrender_share");
    },
    /**
     * **Bug fix: capturing ships that have escaped.**
     * - Off (original): after a victory, the hero can also take ships that have left the battle, if the place where they left is in view on the map.
     * - On: only those that are still there.
     * - Side effects: fewer captured ships, and less money for them.
     * - Takes effect: at the end of the next battle.
     */
    get escaped_not_captured(): boolean {
        return on.has("escaped_not_captured");
    },
    /**
     * **Bug fix: a storm without sound.**
     * - Off (original): when the fleet meets with something strange during a storm (a kraken, a tornado, ...), the scream ends the sound of the storm, and it doesn't
     *   come back, although the storm goes on.
     * - On: the storm is heard again afterwards.
     * - Side effects: none.
     * - Takes effect: at once.
     */
    get storm_sound_lost(): boolean {
        return on.has("storm_sound_lost");
    },
    /**
     * **Bug fix: nations that take ports from each other.**
     * - Off (original): a nation that has a blockade against a much weaker one should take one of its ports now and then, but the game compares the wrong number,
     *   so it never happens.
     * - On: it happens, in about every second month, with the last port in the list that isn't the capital. At the beginning only Turkey and Italy have a blockade,
     *   later a story can bring others. In the same way allies who don't like each other become friendlier.
     * - Side effects: other random numbers come up, and the stories meet other owners of ports.
     * - Takes effect: at the end of the month.
     */
    get port_seizure(): boolean {
        return on.has("port_seizure");
    },
    /**
     * **Bug fix: nations that are after you, or after the pirates.**
     * - Off (original): a nation that hates you more than any other should send its fleets after you, but the order is overwritten at once with the usual one:
     *   they attack the fleets of your nation. In the same way a nation that fights the pirates never hunts the last three of their nine fleets.
     * - On: its warships hunt you, once you have a title, and its merchants go to ports of your nation. Against pirates it hunts all of them.
     * - Side effects: the game is harder if you have enemies, and other random numbers come up.
     * - Takes effect: at the end of the month, and then with each fleet that leaves home.
     */
    get hunt_hero(): boolean {
        return on.has("hunt_hero");
    },
    /**
     * **Bug fix: the leader of the pirates keeps pace with you.**
     * - Off (original): the other five heroes and Antonio Khan, who leads the pirates, get higher levels when you do. But for Khan the game looks at the levels of
     *   somebody else, Simon Sekeira, a merchant of Portugal, and raises them; Khan only gets better abilities.
     * - On: Khan gets the levels.
     * - Side effects: other random numbers come up.
     * - Takes effect: at the end of the month.
     */
    get rival_growth(): boolean {
        return on.has("rival_growth");
    },
    /**
     * **Bug fix: new ships for the fleets of each nation.**
     * - Off (original): every month the fleets of all nations, and the pirates, get new ships. How many and how good they are should depend on the power of the nation, but the game
     *   looks at Portugal's for all of them.
     * - On: it looks at that of each nation.
     * - Side effects: other random numbers come up. If your nation is rich, its fleets become stronger, and those of poor ones weaker.
     * - Takes effect: at the end of the month.
     */
    get fleets_by_power(): boolean {
        return on.has("fleets_by_power");
    },
    /**
     * **Bug fix: fleets that set out with one ship.**
     * - Off (original): a fleet that has lost its commander should get a new one when it has 4 or 5 ships again, but the game counts its first ship ten times. So
     *   one ship is enough.
     * - On: it counts the ships.
     * - Side effects: other random numbers come up. In practice little changes, because most fleets get ten new ships at once.
     * - Takes effect: at the end of the month.
     */
    get commander_ships(): boolean {
        return on.has("commander_ships");
    },
    /**
     * **Bug fix: whose friendship suffers when fleets fight.**
     * - Off (original): when a fleet attacks one of another nation, out of your sight, the two nations should like each other less. But instead of the attacker's
     *   nation the game takes that of the fleet that was in a port last; and if the attacked fleet is destroyed, the merchants of some nation get a new destination
     *   instead.
     * - On: it's the attacker's nation and the attacked one.
     * - Side effects: other nations become enemies than in the original, and other random numbers come up.
     * - Takes effect: with the next battle of such fleets.
     */
    get battle_nations(): boolean {
        return on.has("battle_nations");
    },
    /**
     * **Bug fix: who helps a hero who has changed sides.**
     * - Off (original): in a battle, a fleet nearby helps the hero if it belongs to the nation for which he has begun the game. After Defect it's still the old nation that helps him, and never the
     *   new one. The same with the guard fleets that go after somebody who hunts the hero, and with the guards at the Harbor of a port whose nation has a blockade: whether they may have gone home in
     *   the evening is asked for the old nation. And the enemies of the old nation, if they attack stronger ones, go on hunting him, those of the new one don't.
     * - On: his present nation counts in all four places. Its fleets help him in battles, and those of the old one only an enemy from their own nation.
     * - Side effects: none.
     * - Takes effect: at once.
     */
    get defector_helpers(): boolean {
        return on.has("defector_helpers");
    },
    /**
     * **Bug fix: pirates who are after merchants.**
     * - Off (original): pirates who attack merchants attack any weaker fleet that they meet, also warships, because of a mistake in a comparison.
     * - On: only merchants.
     * - Side effects: other random numbers come up.
     * - Takes effect: with the next fleet that they meet.
     */
    get pirates_merchants(): boolean {
        return on.has("pirates_merchants");
    },
    /**
     * **Bug fix: fame for a merchant who gives up again and again.**
     * - Off (original): a merchant with much less strength than the hero gives up as soon as he is attacked. That counts as an enemy who has fled, with 200 Piracy Fame or more, and he sails on with
     *   everything he has: so he can be attacked again at once, as often as the player likes.
     * - On: the same fleet brings fame for giving up only once in a calendar month. Battles that take place count as before.
     * - Side effects: less Piracy Fame. Relations with his nation still suffer each time.
     * - Takes effect: with the next merchant who gives up. Which fleets have given up is kept in saved games; the DOS game can still load them.
     */
    get merchant_gives_up_fame(): boolean {
        return on.has("merchant_gives_up_fame");
    },
    /**
     * **Bug fix: whom the pirates choose.**
     * - Off (original): the pirates are out to get the most powerful nation that they don't like, but the numbers that the game compares don't fit into 16 bits. So
     *   a nation with a Profit of 1,600 can count less than one with 200.
     * - On: it is the most powerful one.
     * - Side effects: other random numbers come up later.
     * - Takes effect: at the end of the month.
     */
    get pirates_target(): boolean {
        return on.has("pirates_target");
    },
    /**
     * **Bug fix: fleets near the port where you are.**
     * - Off (original): while you are in a port, the fleets nearby look for their way on the map of the town instead of the sea around it. So they sail through its
     *   streets, and when you leave the port, some of them are on land and can't move.
     * - On: while you are in a port they sail as all other fleets do that you can't see, from one point of their route to the next.
     * - Side effects: other random numbers come up.
     * - Takes effect: with the next turn of a fleet.
     */
    get fleets_in_streets(): boolean {
        return on.has("fleets_in_streets");
    },
    /**
     * **Bug fix: fleets that find no way.**
     * - Off (original): when a fleet near you finds out that land is between it and the place where it wants to go, its next step is to the south, at twice its speed. The
     *   game takes "there is no way" for the number of a direction, and reads what that means from behind its tables. Then the fleet sails straight on to that
     *   place, up to the coast.
     * - On: without this step.
     * - Side effects: the fleet is a little further north, so later it can meet others.
     * - Takes effect: with the next fleet that finds no way.
     */
    get fleet_no_way_heading(): boolean {
        return on.has("fleet_no_way_heading");
    },
    /**
     * **Bug fix: the chart from the far south.**
     * - Off (original): when you open Info > Chart while your fleet is at the southern edge of the world, the frame begins half outside of it, and nothing but an arrow key brings
     *   it back. If you press Enter at once, the game draws what is below the world, from other memory. In many places (off Antarctica south of Africa and of the Indian
     *   Ocean, for example) it then tries to unpack a part of the map that doesn't exist, and hangs for hours.
     * - On: the frame begins at the edge, with the fleet in its lower half.
     * - Side effects: none.
     * - Takes effect: the next time the chart is opened.
     */
    get chart_far_south(): boolean {
        return on.has("chart_far_south");
    },
    /**
     * **Bug fix: fleets that sail out of the sea around you.**
     * - Off (original): only the fleets in a square of 72 x 72 tiles around you really sail. One that comes to the edge of it and wants to go on gets the upper left
     *   corner of the square as its next goal, because the game forgets to add where the fleet is in it. So it sails to the north-west, and from there to the
     *   edge again, or it stays in the corner, until you are somewhere else. There can be a crowd.
     * - On: it goes on to the next point of its route, like the fleets that you can't see.
     * - Side effects: fleets are somewhere else than in the original, so they meet others, and other random numbers come up.
     * - Takes effect: with the next fleet at the edge. Those in the corner already go on, too.
     */
    get waypoint_corner(): boolean {
        return on.has("waypoint_corner");
    },
    /**
     * **Bug fix: Auto Sail to a port to which nobody on board knows the way.**
     * - Off (original): the first mate only sails where the hero has been before. If there is no such way, the game reads the next point of the route from memory that has
     *   nothing to do with it. So he sails off in a wrong direction, and stops after some hours or days, where he finds no way around a coast.
     * - On: the fleet stays where it is.
     * - Side effects: none.
     * - Takes effect: when Auto Sail is chosen, or at the next point where the first mate looks for the rest of the way.
     */
    get auto_sail_no_way(): boolean {
        return on.has("auto_sail_no_way");
    },
    /**
     * **Bug fix: Auto Sail gets stuck at some coasts.**
     * - Off (original): the fleet steers straight for its next goal, and tries again and again if a turn or a current has brought it to where a coast is in between. At some places it does so for ever, e.g. off
     *   Newfoundland, on every voyage from the Caribbean to Europe. And where the way around a coast leaves the square of 72 x 72 tiles that the game looks at, it finds none and stops: south of
     *   Australia, off the Antarctic, below Belgrade. Of the voyages between two ports by chance about one in six never ends.
     * - On: it looks for another way as soon as there is land in front of its goal, also outside of that square.
     * - Side effects: on such a voyage the fleet is somewhere else than in the original, so other random numbers come up. The fleets of the computer still sail as in the original.
     * - Takes effect: with the next step of Auto Sail, or on the way to a place chosen with Set Destination. A fleet that is stuck goes on.
     */
    get auto_sail_stuck(): boolean {
        return on.has("auto_sail_stuck");
    },
    /**
     * **Bug fix: the speed of ships with much cargo.**
     * - Off (original): a ship sails the slower the fuller it is, but with more than 327 units on board (cargo, sailors and guns) the game's number gets too large, and the
     *   ship nearly always sails as if it was almost empty. The same happens if it carries more than 1.8 times what it can.
     * - On: it's as slow as its cargo makes it: full, it has about half the speed of an empty one.
     * - Side effects: large ships with much cargo need longer, and so more water and food.
     * - Takes effect: at once.
     */
    get cargo_speed_wrap(): boolean {
        return on.has("cargo_speed_wrap");
    },
    /**
     * **Bug fix: the date when the hero's time is over.**
     * - Off (original): when the last day of 1553 is over, the text says that the hero gave up on December 31st, 1554.
     * - On: 1553.
     * - Side effects: none.
     * - Takes effect: at once.
     */
    get retirement_date_text(): boolean {
        return on.has("retirement_date_text");
    },
    /**
     * **Bug fix: the pause after each page of the book at the end.**
     * - Off (original): in the book of a story's ending, after a page's lines are typed, END waits 3 ticks (of 17.2 ms) for each character fewer than 336, but the number is cut to a
     *   byte: 0 to 4.4 s, by chance (João's pages 0.7, 3.8, 2.6, 0.4 and 1.3 s). end_book_text.
     * - On: the full wait, from 2.0 to 11.4 s (João's 5.0, 8.2, 11.4, 9.2 and 10.0 s), so that a page with fewer lines stays longer. The book can't be skipped (but with `ending_skip`),
     *   so it lasts 13 to 40 s longer.
     * - Side effects: none; END has no random numbers.
     * - Takes effect: with the next page.
     */
    get book_page_wait(): boolean {
        return on.has("book_page_wait");
    },
    /**
     * **Bug fix: music in the title menu after a game.**
     * - Off (original): the title menu's music is started before the tables of a new game are loaded, so it goes by the setting BGM of the game that has just ended: if that was off, the menu is silent.
     *   At the start of the program it always plays, and a new game begins with music, too.
     * - On: the music is started after the tables are loaded, so it always plays there.
     * - Side effects: none.
     * - Takes effect: when a game ends.
     */
    get title_music_again(): boolean {
        return on.has("title_music_again");
    },
    /**
     * **Bug fix: no beep at the start.**
     * - Off (original): KOEI.COM beeps through the PC speaker (a BEL through the BIOS) as the player starts the game, and the page plays that as a short tone.
     * - On: no tone. The page decides it (main.ts): the Worker tells it of the beep before the game has read anything, so before it has got the options.
     * - Side effects: none.
     * - Takes effect: at the next start of the game.
     */
    get launcher_beep(): boolean {
        return on.has("launcher_beep");
    },
    /**
     * **Bug fix: small deposits in the bank.**
     * - Off (original): with 1,000 gold or less the bank says "You don't have any gold to deposit." (`bank_cmd_deposit`).
     * - On: any gold can be deposited; only without any it says that.
     * - Side effects: none.
     * - Takes effect: with the next Deposit.
     */
    get bank_small_deposit(): boolean {
        return on.has("bank_small_deposit");
    },
    /**
     * **Bug fix: more of the same goods in the market.**
     * - Off (original): a ship with five kinds of goods takes no more goods, not even more of a kind that it carries, though they would go into the same place. If every ship
     *   with room has five kinds, the first mate says "we've got too many kinds of goods" and the market doesn't open (`market_ship_cargo_flags`).
     * - On: more of a kind that a ship carries fits. The market opens whenever a ship has room, also when its five kinds are none that the market sells: the player
     *   can at least see the goods and the prices, and a ship that can't take the chosen goods can't be chosen.
     * - Side effects: none.
     * - Takes effect: at once.
     */
    get market_same_goods(): boolean {
        return on.has("market_same_goods");
    },
    /**
     * **Bug fix: the price of Locate.**
     * - Off (original): the cartographer's Locate costs 20,000 gold, but with exactly 20,000 he says "I'm afraid you don't have enough gold."
     * - On: 20,000 are enough.
     * - Side effects: none.
     * - Takes effect: with the next Locate.
     */
    get locate_price(): boolean {
        return on.has("locate_price");
    },
    /**
     * **Bug fix: which villages the collectors' rumours are about.**
     * - Off (original): Rumor tells of the first village that nobody has seen among the discoveries 0 to 49 of the table, though the 50 of a game are drawn from 98. So about
     *   half of them never come up, and once those are seen, the collector has "nothing new".
     * - On: the first of all 98 that the game has and nobody has seen. As long as one of the first 50 is left, that is the same one as in the original.
     * - Side effects: where the original says "nothing new", he tells of a village now, and for that draws a random number (the hero's Luck), or three (a wrong position); so the
     *   random numbers after it differ from the original's. Nowhere else.
     * - Takes effect: with the next rumour.
     */
    get rumor_villages(): boolean {
        return on.has("rumor_villages");
    },
    /**
     * **Bug fix: a collector's rumour stays the same for a month.**
     * - Off (original): each Rumor draws anew whether the collector knows the village's position (random(80) at most the hero's Luck) or gives a wrong one. Asking again
     *   and again shows which position is the true one: the one that comes back.
     * - On: in the month in which he has told of a village, he gives the same position for it again, right or wrong. When the month changes, or the hero has seen that
     *   village, so that the rumour is about another one, he answers anew. The random numbers are drawn as in the original; only what he says is replaced.
     * - Side effects: what he said is kept in the save in bytes that the DOS game never reads (snr_state_t.spare of the hero's story); a game saved before or by the
     *   DOS game has nothing kept.
     * - Takes effect: with the next rumour.
     */
    get rumor_fake_kept(): boolean {
        return on.has("rumor_fake_kept");
    },
    /**
     * **Bug fix: nobody names a port that the story hides.**
     * - Off (original): Joao's and Ernst's stories hide Sakai and Nagasaki (Ernst's also Changan) until the story leads there: the lookouts never see them, so the hero can't
     *   find them. Yet a guest in the Pub tells of them with their latitude and longitude, another one says who is there, the Guild gives jobs to them and the waitress's
     *   Job Info says where they are, and the Bank asks the hero to collect a debt from Jack Diffson in Nagasaki.
     * - On: while a port is hidden, the Pub's tip about an unknown port skips it as it skips known ones; the gossip about who is in a port nearby is about the next port
     *   below it; a job of the Guild that would go there goes on in the same direction to the next port (past the last port, the nearest one below), and the waitress names
     *   that one; a debtor who lives there counts as being nowhere, so the Bank draws another one. No nation sends its merchants there, so neither
     *   the Guild's report on a country, nor the waitress's on its fleets, nor a commander met at sea names it as their destination. No other fleet ever sails there: the
     *   others go home, guard, hunt, or follow the stories, none of which leads to a hidden port.
     * - Side effects: the random numbers of the Pub's tip and of the Bank's debtor can differ from the original's, and jobs go to other ports. The month's end draws no
     *   chance for a hidden port when it chooses the merchants' port, so from then on the world's random numbers differ from the original's in Joao's and Ernst's games
     *   while Japan is hidden.
     * - Takes effect: with the next guest, job or debt; for the merchants at the next end of a month (those that sail to a hidden port already go on there).
     */
    get hidden_ports_unmentioned(): boolean {
        return on.has("hidden_ports_unmentioned");
    },
    /**
     * **Bug fix: a treasure map's cross.**
     * - Off (original): a treasure map draws its cross on the tiles of a village, so every village that the map shows has a cross: 6 of the 98 maps show two. Where a port
     *   was, the land can have the climate of the row of blocks above it, because the original looks for the next climate after 24 rows of large tiles, as if they were
     *   small ones; of the 98 maps that changes only a part of the window of discovery 20 that the map doesn't show.
     * - On: only the map's own village has the cross, the other villages are land; and the land has the climate of its own row, as on the chart.
     * - Side effects: none; only the picture.
     * - Takes effect: with the next treasure map.
     */
    get treasure_map_crosses(): boolean {
        return on.has("treasure_map_crosses");
    },
    /**
     * **Bug fix: the Guild's jobs in January.**
     * - Off (original): the random numbers of the stories begin each time with a seed of (sea experience + sea level) x month x year + day (+ the hour for the hero's
     *   own story). The month counts from 0, so in January the seed is only the day (and the hour): the Guild offers the same jobs on the same day of January in every
     *   year, whatever the hero has done.
     * - On: January counts as month 12, so its seed depends on the experience and the year as in the other months. The other eleven months stay exactly as they are,
     *   so the stories go on as in the original there.
     * - Side effects: in January the stories draw other random numbers: other jobs and missions, other outcomes of what a story leaves to chance.
     * - Takes effect: with the next run of a story.
     */
    get january_jobs(): boolean {
        return on.has("january_jobs");
    },
    /**
     * **Bug fix: the Guild's jobs while the ruler waits.**
     * - Off (original): the jobs are drawn when the hero comes into a Guild. But as soon as he has fame enough for the next title, the story draws only his ruler's next mission there and jumps over
     *   the list: every Guild has the same three jobs as the last time, for months, until he goes to see his ruler.
     * - On: the list is drawn then, too, after the mission and with the next random numbers.
     * - Side effects: none; the mission is the same.
     * - Takes effect: the next time that the hero comes into a Guild. With `guild_jobs` it is always so.
     */
    get jobs_while_ruler_waits(): boolean {
        return on.has("jobs_while_ruler_waits");
    },
    /**
     * **Bug fix: a debt collected before the bank has named the debtor.**
     * - Off (original): with the job Collect Debt from the Guild, the number of the debtor is that of a port until the hero has been in the Bank in Venice, and the debt has the amount of his last job, e.g.
     *   of the lots of goods. Whoever has that number pays it if the hero meets him in a Pub or a Lodge, up to 7,000,000 gold, which the hero keeps, and informants know where he is.
     * - On: nobody is the debtor until the Bank has said who it is.
     * - Side effects: none. With `guild_jobs` it is always so.
     * - Takes effect: at once.
     */
    get debtor_named_first(): boolean {
        return on.has("debtor_named_first");
    },
    /**
     * **Bug fix: jobs about people who don't exist any more.**
     * - Off (original): the Bank draws the debtor, and the Guild the person who has the map of the treasure for the ruler, among the people who look for work in the ports. Somebody without a face of
     *   his own who has lost his fleet to the hero is gone, but his record still has a port, so he can be drawn, too. Nobody ever meets him, and the job can't be done, unless a new person gets his
     *   record later.
     * - On: somebody else is drawn in place of him.
     * - Side effects: none.
     * - Takes effect: with the next debtor, and the next treasure. With `guild_jobs` and `royal_missions` it is always so.
     */
    get job_person_exists(): boolean {
        return on.has("job_person_exists");
    },
    /**
     * **Bug fix: a job that locks the hero in a port.**
     * - Off (original): in a building a job of the Guild or a mission of the ruler has its say first, and the hero's own story has to wait until the next visit. In five parts of the stories the
     *   Harbor sends him back until a scene of his has come in one building: Ali's in the Bank of Venice (twice), Otto's in a Market and in London's Guild, Catalina's in a Market. With a job about
     *   which somebody there wants to hear, the scene never comes, and he can't leave the port until he gives the job up.
     * - On: his own story has its say first, and the job waits for the next visit. If the story only says what it always says there, he hears about the job in the same visit.
     * - Side effects: none; which of the two comes first makes no difference to the random numbers.
     * - Takes effect: the next time that the hero goes into a building. Whoever is locked in can go on at once.
     */
    get own_story_first(): boolean {
        return on.has("own_story_first");
    },
    /**
     * **Bug fix: stories that take the hero's items.**
     * - Off (original): some gifts come onto a fixed place among the hero's items, whatever is there. In Joao's story that is his mother's Aqua Tiara and the Rapier in Lisbon's Item Shop, in Catalina's
     *   the Saber, in Otto's the king's three gifts, in Pietro's the Duchess's Sextant and Telescope, in Ali's the Cat. Who has bought something before can lose it. And who has 20 items when Pietro
     *   brings Poseidon's Staff to Massawa has to give him the last one for it, even an armour that he wears.
     * - On: if its place is taken, a gift goes onto a free one; without any free place it is left out, and so is a weapon or an armour that he has already. Pietro waits with the staff until the hero has a
     *   free place: he says so in every building of Massawa, and the building opens as always. Who has nothing that a shop would take or that can be used up still makes the exchange, but for what he
     *   needs least: a Tax Permit, the map of a treasure that is dug up, or a Letter of Marque.
     * - Side effects: none.
     * - Takes effect: with the next gift.
     */
    get story_gifts(): boolean {
        return on.has("story_gifts");
    },
    /**
     * **Bug fix: the Duchess takes Pietro's money.**
     * - Off (original): when the Duchess in Lisbon hires Pietro, his gold is set to 5,000, even if he has more, and his bank account to 0: that pays off his debt, but savings are gone, too.
     * - On: he gets what is missing to 5,000 gold, and keeps what he has if that is more. His debt is paid off, his savings stay.
     * - Side effects: the same for Ernst when Mercator hires him, right at the beginning of his story.
     * - Takes effect: when he meets her.
     */
    get duchess_gold(): boolean {
        return on.has("duchess_gold");
    },
    /**
     * **Bug fix: Ali without a title in Istanbul.**
     * - Off (original): in one part of Ali's story the Sultan sends for him, and until he has been there every door of Istanbul turns him away, the Harbor, too. But the guard of the Palace only lets
     *   a hero in who has a title, or for whom his own ruler has a mission. If Ali has just lost his title, or serves another ruler without one, he can't leave the city any more.
     * - On: the guard lets him in while the Sultan waits for him in his story. The same in a later part, where only the Sultan's own subject can't leave.
     * - Side effects: none.
     * - Takes effect: at once.
     */
    get story_opens_palace(): boolean {
        return on.has("story_opens_palace");
    },
    /**
     * **Bug fix: the ruler wants no more discoveries than there are.**
     * - Off (original): for the mission to make discoveries the ruler wants some that are worth 50 points together, from the third title on 100, from the sixth on 150. The game has 50 of 10 to 100 points,
     *   and those that a collector has bought don't count. The story script leaves the mission out only when all 50 are reported: with a few left it can't be finished, and who gives up loses half of
     *   his fame of all three kinds. And when all are reported, the ruler has a treaty with another nation or a letter for the hero, even if there are still treasures to be found.
     * - On: he asks for discoveries only if those that nobody has reported yet, found or not, are worth enough. Else he wants a treasure, if one can still be dug up. If not, he has a treaty with another
     *   nation, or up to the first title a letter to its ruler. If the mission goes on and the hero shows him the last discovery that is left, or there is none any more, he is content and gives the title.
     * - Side effects: a hero can be sent for a treasure before he has the second title.
     * - Takes effect: with the next Meet Ruler, also for a mission that the hero is on already.
     */
    get discovery_mission_left(): boolean {
        return on.has("discovery_mission_left");
    },
    /**
     * **Bug fix: a treasure map for a treasure that is already found.**
     * - Off (original): when the hero has dug up his ruler's treasure, the map is gone, and the guest in the Pub who has sold it to him offers it again for 1,000 gold.
     * - On: he only asks whether the hero isn't done yet, as he does while the hero has the map.
     * - Side effects: none.
     * - Takes effect: at once.
     */
    get treasure_map_once(): boolean {
        return on.has("treasure_map_once");
    },
    /**
     * **Bug fix: Catalina's story ends without its last battle.**
     * - Off (original): in the last part of her story Catalina has to beat Martinez, whose ships are the fleets of the pirates. After her first battle against one of them, even if she has fled from
     *   it, the next enemy who loses his fleet ends the story, also a merchant.
     * - On: only a pirate who loses his fleet ends it.
     * - Side effects: none.
     * - Takes effect: at the end of the next battle.
     */
    get catalina_ending_pirates(): boolean {
        return on.has("catalina_ending_pirates");
    },
    /**
     * **Bug fix: the ruler wants no treasure when none is left.**
     * - Off (original): the mission to find a treasure is for the first of seven of which the hero hasn't bought the map yet. When the hero has brought the ruler all seven, the story script has a letter or a treaty instead, even
     *   if there is still a lot to discover. One of which he has the map and that he doesn't bring, because he has given up the mission or sold it, isn't counted: then the search for the next one never ends, and
     *   the game hangs. The port ends it with a message.
     * - On: when none is left, the ruler wants discoveries, if there are enough for what he asks. If not, he has the letter or the treaty.
     * - Side effects: none.
     * - Takes effect: with the next Meet Ruler; for a letter or treaty that is already drawn, when the hero enters another building before.
     */
    get treasure_search_ends(): boolean {
        return on.has("treasure_search_ends");
    },
    /**
     * **Bug fix: queen, king and ace in Blackjack.**
     * - Off (original): "Sequence in the same suit" are three cards that follow each other in the pack: 6, 7 and 8 of a suit, but also queen and king with the ace of the **next**
     *   suit, and not with their own ace (the last suit's queen and king with none).
     * - On: queen, king and ace of the same suit; with the next suit's ace it's an ordinary 21.
     * - Side effects: none; the cards and the random numbers are the same.
     * - Takes effect: with the next round.
     */
    get blackjack_sequence(): boolean {
        return on.has("blackjack_sequence");
    },
    /**
     * **Bug fix: the colours of the Pub after Recruit Crew.**
     * - Off (original): the card of a ship's crew changes the colours to those of Ship Info, for the whole screen, and the Pub keeps them until the hero leaves it.
     * - On: when the sailors are placed, the Pub's colours come back (`crew_assign_screen`).
     * - Side effects: none.
     * - Takes effect: at the next Recruit Crew.
     */
    get pub_palette(): boolean {
        return on.has("pub_palette");
    },
    /**
     * **Bug fix: the ships that a ruler has for the hero after Defect.**
     * - Off (original): the new ruler forgets the gold that he had put aside for the hero and the type of the ships, but not how many: the hero can get them, as Balsas.
     * - On: their number is forgotten too, as each month does it (`nation_monthly_royal_aid`).
     * - Side effects: none.
     * - Takes effect: with the next Defect.
     */
    get defect_ships(): boolean {
        return on.has("defect_ships");
    },
    /**
     * **Bug fix: the advance for Buy Goods.**
     * - Off (original): the head trader in the Market gives 10,000 gold in advance for every job of the Guild to buy goods, whatever they are worth. He was surely meant to give
     *   as much as the goods cost, at most 10,000, but in the story script only one byte of this number is left. The payment on delivery contains the advance once
     *   more, so a hero without a title gets 21,000 gold in all for goods worth 1,000, and he keeps the 10,000 if he is too late.
     * - On: he gives what the goods cost (1,000 up to Squire, 5,000 from Knight to Baron, 20,000 from Viscount on, less if 250 lots cost less), at most 10,000. So such a job brings
     *   3,000, 15,000 and 40,000 gold in all.
     * - Side effects: a beginner earns much less with these jobs. With `guild_jobs` there is nothing to change: the Guild's own jobs have an advance of their own.
     * - Takes effect: with the next offer of the head trader. A job that the hero has already agreed to keeps its terms.
     */
    get buy_goods_advance(): boolean {
        return on.has("buy_goods_advance");
    },
    /**
     * **Bug fix: goods for nothing from Transport Goods.**
     * - Off (original): the head trader loads his goods on the hero's ships. Who then gives the job up, or comes too late, loses some Trade Fame, but keeps the goods and can sell them, or has sold
     *   them already.
     * - On: he has to buy what hasn't arrived, for the usual price in one of the two ports, whichever is higher, or for what the Market pays that day, if that is more. The head trader says how much
     *   it is before he gives up. What he doesn't carry is taken from his account at the bank, and the rest becomes a loan.
     * - Side effects: less gold.
     * - Takes effect: at once, also for a job that you already have. No effect on the jobs of `guild_jobs`, where it is always so.
     */
    get transport_given_up(): boolean {
        return on.has("transport_given_up");
    },
    /**
     * **Bug fix: large purchases and the prices of a port.**
     * - Off (original): a purchase in the market raises the price levels of the port by what it cost, but only the lowest 16 bits of the sum count: 65,536 gold count as nothing,
     *   300 Carpets at 252 (75,600 gold) as 10,064. The same for the second step of a sale, which lowers all levels.
     * - On: the whole sum.
     * - Side effects: large purchases make the goods dearer, and large sales cheaper, as they should.
     * - Takes effect: with the next purchase or sale.
     */
    get market_rise_wrap(): boolean {
        return on.has("market_rise_wrap");
    },
    /**
     * **Bug fix: too few sailors at the helm in red.**
     * - Off (original): a hint of the townspeople says that the number at the helm is red when it is too small, but nothing in the game does that.
     * - On: it is red where it is below the ship type's Minimum Crew, which makes the ship slower: in Assign Crew, the table of the fleet, the card of Ship Info, the card of the
     *   crew in the Pub and the table of Harbor > Sail.
     * - Side effects: none.
     * - Takes effect: with the next picture of these.
     */
    get helm_shown_red(): boolean {
        return on.has("helm_shown_red");
    },
};

export type OptionId = keyof typeof opt;

/**
 * What the player reads beside the switch of each option: its name, and what happens when it is on. `kind`: it concerns the keyboard or the mouse, makes something easier, changes the
 * balance of the game, or only its picture; a "format" is how it writes times and dates; all others correct mistakes of the original. An "experiment" is only for the trading bot: the page doesn't
 * show it. Fixes, conveniences and formats also say what happens without them, in the original: `off`. The page shows "Off: ..." and "On: ...", so neither sentence repeats these words.
 */
export type OptionText = { readonly title: string; readonly on: string } & ({ readonly off: string; readonly kind?: "convenience" | "format" }
    | { readonly off?: never; readonly kind: "keyboard" | "mouse" | "balance" | "picture" | "experiment" });

/** OptionText of each option. */
export const OPTION_TEXTS: Readonly<Record<OptionId, OptionText>> = {
    leap_year: {
        title: "Leap years",
        off: "February always has 28 days.",
        on: "February has 29 days every fourth year.",
    },
    printf_sign_padding: {
        title: "Negative and very large numbers",
        off: "They can be written wrongly, e.g. \"000-5\".",
        on: "They are written correctly.",
    },
    dbcs_colon: {
        title: "Colon in the battle orders",
        off: "\"Turn 1   Attack\".",
        on: "\"Turn 1 : Attack\".",
    },
    nominal_speed_sails: {
        title: "Speed in Ship Info",
        off: "It goes by the wrong sails, so a Full-rigged Ship seems slow.",
        on: "It goes by the ship's own sails.",
    },
    any_key_lost: {
        title: "Any key is enough",
        off: "Where the game waits for a key, it misses about every second one.",
        on: "The first key counts.",
    },
    panel_power_tacking: {
        title: "Power and Tacking at sea",
        off: "The two bars are mixed up.",
        on: "Each bar is under its own name.",
    },
    sprites_after_menu: {
        title: "Ships and people after a menu",
        off: "They vanish for a moment when a menu closes.",
        on: "They stay.",
    },
    pocket_watch_time: {
        title: "Pocket Watch",
        off: "It is wrong, e.g. \"10:60 PM\" in the morning.",
        on: "It shows the right time.",
    },
    last_item_again: {
        title: "The last item is used only once",
        off: "The list stays open, and Enter uses the item again and again.",
        on: "The list closes after it.",
    },
    instrument_without_mates: {
        title: "A sextant, but no mates",
        off: "Without any mates you have to choose one from an empty list.",
        on: "Your hero tries it himself at once.",
    },
    market_rate_specialty: {
        title: "Specialties in Market Rate",
        off: "Ten ports with a spice show a wrong price for it.",
        on: "You see the real price.",
    },
    haggle_hero_skill: {
        title: "Negotiation in the market",
        off: "After your first offer your bookkeeper's skill counts, too.",
        on: "Only your own skill counts.",
    },
    bank_repay_extra_key: {
        title: "Paying back a debt",
        off: "The bank's last words need two key presses.",
        on: "One is enough.",
    },
    item_shop_night_greeting: {
        title: "Secret items in the Item Shop",
        off: "The shop never tells you about them.",
        on: "It does while it sells them, from 2:00 to 3:00 at night.",
    },
    fortune_duke_rank: {
        title: "A Duke's fortune",
        off: "The fortune teller says how far a Duke's next title is, though there is none.",
        on: "Nothing about a next title.",
    },
    recruit_rich: {
        title: "Recruiting with a lot of gold",
        off: "With about 400,000 gold or more, you can sometimes recruit only a few.",
        on: "Everybody who wants to come can.",
    },
    hire_high_rank: {
        title: "Mates for a famous hero",
        off: "Good mates refuse a famous Duke.",
        on: "Every title makes it easier to hire mates.",
    },
    treat_rumor_wrap: {
        title: "Generous rounds in poor ports",
        off: "In poor ports a very generous round never gets you a hint where goods sell well.",
        on: "The more you pour, the likelier you get one.",
    },
    waitress_job_texts: {
        title: "Job Info from a waitress",
        off: "Where the port of a letter should be, there is a gap.",
        on: "She names the port.",
    },
    waitress_far_goods: {
        title: "Where Cinnamon and Ivory are sold",
        off: "No waitress ever knows where you can buy Cinnamon, Nutmeg, Tobacco or Ivory for a job.",
        on: "She names the region, or the port if it is in her own region.",
    },
    text_first_letter: {
        title: "Missing first letters",
        off: "\"he area of\".",
        on: "\"the area of\".",
    },
    wages_in_tens: {
        title: "Raises that nobody gets",
        off: "109 in place of 100 costs you nothing, but still makes a mate more loyal.",
        on: "Only what the mate really gets counts.",
    },
    equip_extra_key: {
        title: "Putting something on",
        off: "After YES the question stays until you press another key.",
        on: "It goes away at once.",
    },
    ship_table_left: {
        title: "The table of ships goes away",
        off: "It stays behind the menu after Transfer Cargo, Assign Crew and the like.",
        on: "It closes together with them.",
    },
    crew_split_rounding: {
        title: "The sailors that Crew shows",
        off: "0 % can still show one sailor, who never does anything.",
        on: "The numbers are right, and they are what counts.",
    },
    ending_skip: {
        title: "Skipping an ending",
        on: "Esc, B on a gamepad, the right button or a long press asks whether to skip it.",
        kind: "keyboard",
    },
    intro_one_key: {
        title: "One key skips the intro",
        on: "Any key or click leads straight to the title menu. The original needs at least two.",
        kind: "keyboard",
    },
    town_any_key_walks: {
        title: "Only the arrow keys walk",
        on: "In the original every other key is a step too, even Esc.",
        kind: "keyboard",
    },
    menu_keys: {
        title: "F1 to F4 close their menu again",
        on: "Another of these keys opens its own menu, and Left and Right go to the next one.",
        kind: "keyboard",
    },
    more_shortcuts: {
        title: "More shortcuts",
        on: "M for the map, J for the journal, I for the items, Esc for the Options, W A S D to walk and steer, Space for Enter, and letters for the commands in battle. The list below has them all.",
        kind: "keyboard",
    },
    arrow_keys_steer: {
        title: "The arrow keys steer the fleet",
        on: "Two held together sail diagonally.",
        kind: "keyboard",
    },
    battle_course_keys: {
        title: "The arrow keys sail and aim in battles",
        on: "They steer the ship in Move, and jump from ship to ship when you choose one. The number pad still moves the cursor hex by hex.",
        kind: "keyboard",
    },
    click_walks_there: {
        title: "Your hero walks to the pointer",
        on: "Hold the button, and he comes. In the original he walks the way you last moved the mouse, wherever the pointer is.",
        kind: "mouse",
    },
    click_beside_closes: {
        title: "A click beside a menu closes it",
        on: "A click on Fleet, Crew, Info or Navigation opens that menu at once.",
        kind: "mouse",
    },
    hover_selects: {
        title: "The item under the pointer is selected",
        on: "Without pressing a button.",
        kind: "mouse",
    },
    click_between_items: {
        title: "A click between two items counts, too",
        on: "It chooses the nearer one. Helps on small screens.",
        kind: "mouse",
    },
    compass_reach: {
        title: "Bigger compass and steering wheel",
        on: "You can click half as far again from the middle, and between two directions. Helps on small screens.",
        kind: "mouse",
    },
    held_opens_nothing: {
        title: "Walking and steering opens no menu",
        on: "When you hold the button to walk or steer and come over the menu buttons, nothing happens.",
        kind: "mouse",
    },
    click_one_step: {
        title: "A click in a port is one step",
        on: "Hold the button to walk on.",
        kind: "mouse",
    },
    keys_ignore_pointer: {
        title: "Keys don't care where the mouse is",
        on: "In the original F4 opens Fleet if the pointer happens to be on that button.",
        kind: "mouse",
    },
    auto_save: {
        title: "Save automatically",
        off: "Only you save the game.",
        on: "It is also saved when you leave a port, at most every 5 minutes, in slots 9 and 10.",
        kind: "convenience",
    },
    quick_battles: {
        title: "Quick battles",
        off: "The other ships take their time.",
        on: "They move 4 times as fast, except when your flagship is attacked.",
        kind: "convenience",
    },
    number_pad_drag: {
        title: "The number pad in your hand",
        on: "Its bar follows the mouse until you let go, so you always reach the maximum. And moving the pad keeps the number.",
        kind: "mouse",
    },
    list_drag: {
        title: "Dragging scrolls long lists",
        on: "Pull the ports in Auto Sail up or down. After a quick pull they go on for a while. A click or a tap still chooses.",
        kind: "mouse",
    },
    number_pad_steps: {
        title: "Left and Right on the number pad",
        on: "They change the number by 1, faster while held. So does the mouse wheel.",
        kind: "keyboard",
    },
    name_keys_move: {
        title: "Names with the arrow keys",
        on: "Move over the letters and press Enter to type one, so a gamepad is enough.",
        kind: "keyboard",
    },
    number_pad_enter: {
        title: "Enter, Backspace and Del on the number pad",
        off: "5 + 3 Enter gives 5. Backspace and Del do nothing.",
        on: "It gives 8. Backspace deletes a digit, Del all of them.",
        kind: "convenience",
    },
    mouse_wheel: {
        title: "The mouse wheel",
        on: "It scrolls lists, turns the pages of the journal and, with \"Scrolling maps\", moves the maps.",
        kind: "mouse",
    },
    hold_less_more: {
        title: "Holding the button on less and more",
        on: "The number keeps changing, in Assign Crew and Rations.",
        kind: "mouse",
    },
    click_on_bars: {
        title: "A click on a bar sets it",
        on: "In Assign Crew, Rations and Settings. You can drag it, too.",
        kind: "mouse",
    },
    look_around: {
        title: "Looking around",
        on: "Shift with the arrow keys, or the gamepad's right stick, moves the view in towns and battles.",
        kind: "keyboard",
    },
    town_diagonals: {
        title: "Walking diagonally in towns",
        on: "With two arrow keys, with 7 9 1 3 on the number pad, or with the gamepad's stick.",
        kind: "keyboard",
    },
    snr_e9_flag_clear: {
        title: "Stories remember what has happened",
        off: "Your NO can make a story forget something. So Joao can get the church's 1,000 gold twice.",
        on: "Stories forget nothing.",
    },
    halved_fame: {
        title: "Losing half your fame",
        off: "Refusing a mission, giving it up or breaking a contract costs half of all your fame, without a warning.",
        on: "You are asked first. Adventure fame is never taken: with too little of it your story can't go on.",
        kind: "convenience",
    },
    snr_e7_negative_gold: {
        title: "Negative amounts of gold in stories",
        off: "They would take all your gold, but no story has one.",
        on: "You would get that much.",
    },
    map_scroll: {
        title: "Scrolling maps",
        off: "Any key closes the Port Map and the closer view of the Chart.",
        on: "The arrow keys, or a click near a side, move them.",
        kind: "convenience",
    },
    port_destination_tiles: {
        title: "A port as the destination",
        off: "Key 5 at sea takes a port only at its upper left corner.",
        on: "Anywhere on the port.",
    },
    village_destination: {
        title: "Villages as destinations",
        off: "Key 5 at sea takes only ports.",
        on: "Also villages that you have seen. When you arrive, your mate asks whether to land.",
        kind: "convenience",
    },
    chart_port_names: {
        title: "Names of ports on the Chart",
        off: "The closer view shows ports without names.",
        on: "It names the ports that you know.",
        kind: "convenience",
    },
    journal_jobs: {
        title: "Jobs in the journal",
        off: "The journal doesn't mention them.",
        on: "It notes every job that you take, with goods, port and time limit, and how it ended.",
        kind: "convenience",
    },
    auto_sail_by_name: {
        title: "Auto Sail by name",
        off: "The ports are listed by region.",
        on: "They are in alphabetical order, and a letter jumps to the next one.",
        kind: "convenience",
    },
    menus_remember: {
        title: "Menus remember your choice",
        off: "Every menu begins at its first item.",
        on: "The cursor is where you left it, until you are back in the street or at sea. Save and Load begin at your last slot.",
        kind: "convenience",
    },
    figurehead_question: {
        title: "No worse figurehead by mistake",
        off: "You can buy a worse one, and the old one is gone.",
        on: "If your ship already has the same one or a better one, the Shipyard asks first.",
        kind: "convenience",
    },
    search_shows_found: {
        title: "Search shows a discovery again",
        off: "Where you have found something, Search says that there is nothing.",
        on: "You see its card once more.",
        kind: "convenience",
    },
    pad_bookkeeper_offer: {
        title: "A named price on the number pad",
        off: "When you haggle, the number pad begins empty.",
        on: "It begins with the price that your bookkeeper or the merchant has named.",
        kind: "convenience",
    },
    pad_present_amount: {
        title: "The number pad begins with what there is",
        off: "It begins empty.",
        on: "It begins with the present number of sailors, goods, bunks, guns or wages. Enter keeps it.",
        kind: "convenience",
    },
    pad_last_bet: {
        title: "The last bet on the number pad",
        off: "At Dice and Black Jack it begins empty.",
        on: "It begins with your last bet, or with the most that you can still bet.",
        kind: "convenience",
    },
    captains_without_jobs: {
        title: "New captains without a job",
        off: "A new ship can take your bookkeeper or first mate away from the job.",
        on: "It goes to a mate without a job, if you have one.",
        kind: "convenience",
    },
    items_sorted: {
        title: "Your items by name",
        off: "In the order in which you got them.",
        on: "In alphabetical order, in every list.",
        kind: "convenience",
    },
    clock_24h: {
        title: "24-hour clock",
        off: "8:00 P.M.",
        on: "20:00.",
        kind: "format",
    },
    date_dmy: {
        title: "Dates as day.month.year",
        off: "5/17/1522 in the journal.",
        on: "17.05.1522.",
        kind: "format",
    },
    charted_share: {
        title: "How much of the world is charted",
        off: "Nobody tells you.",
        on: "A cartographer tells you the percentage when you report.",
        kind: "convenience",
    },
    enemy_number_colors: {
        title: "The enemy's numbers in colour",
        off: "In battles both sides have the same colours.",
        on: "The enemy's numbers are red, and yellow on the flagship.",
        kind: "convenience",
    },
    escape_without_fighters: {
        title: "Ships without fighters escape",
        off: "In a battle all your ships begin with Attack.",
        on: "Those without fighters begin with Escape.",
        kind: "convenience",
    },
    panel_shows_ship: {
        title: "The panel shows the ship that gets orders",
        off: "Beside the map of a battle you always see your flagship.",
        on: "You see the ship that you command or aim at.",
        kind: "convenience",
    },
    detailed_land: {
        title: "Detailed land",
        on: "More accurate deserts. Mixes forests with random grasslands. Adds snow during the winter months.",
        kind: "picture",
    },
    ship_directions: {
        title: "Ships in eight directions",
        on: "At sea, ships on a diagonal course are drawn like that, and no longer turn back and forth on the way to a destination.",
        kind: "picture",
    },
    duel_hero_pictures: {
        title: "Heroes look like themselves in duels",
        on: "Catalina looks like Catalina, not like every other captain.",
        kind: "picture",
    },
    wheel_position: {
        title: "The position under the wheel",
        off: "You must use a Quadrant, Sextant or Theodolite each time.",
        on: "Equip one, and you always see your latitude and longitude at sea, as exactly as it measures. You must know Celestial Navigation yourself.",
        kind: "convenience",
    },
    lookouts_shown_red: {
        title: "More than 12 lookouts in red",
        off: "Nothing shows that more than 12 on a ship don't see any farther.",
        on: "A number above 12 is red.",
        kind: "convenience",
    },
    market_rate_one_page: {
        title: "Market Rate on one page",
        off: "Spices, Food and Others need two pages.",
        on: "You see all goods of a kind at once.",
        kind: "convenience",
    },
    bookkeeper_two_ports: {
        title: "Better advice where to sell",
        off: "In Log of Goods your bookkeeper names the port with the highest price, even at the other end of the world.",
        on: "Two ports, by what you would really earn there and how far you have to sail.",
        kind: "convenience",
    },
    job_goods_hint: {
        title: "Where to buy the goods for a job",
        off: "You have to know, or to ask a waitress.",
        on: "Any Market reminds you which port near by sells them, if you have been there, or else in what part of the world to look.",
        kind: "convenience",
    },
    charting_needs_cartography: {
        title: "The world map requires skills",
        on: "The world map draws only while you or your Chief Navigator has Cartography. On the plus side, a new contract with a cartographer lets you sell what you have already charted.\nTo see your fleet's position on the map at sea, one of you needs Celestial Navigation, and you must carry a Quadrant, Sextant or Theodolite.",
        kind: "balance",
    },
    mate_jobs: {
        title: "More distinct chief mates",
        on: "Your Chief Navigator sails: Auto Sail, the weather, and a faster ship for you. Your First Mate fights at your side, learns from it, and helps against rats and scurvy. The Bookkeeper's Negotiation (and yours) works in Markets and makes ships cheaper.",
        kind: "balance",
    },
    flee_head_start: {
        title: "A head start when you flee",
        on: "After you flee or surrender, nobody attacks you for a day. Your pursuer loses sight of you and has to find you again.",
        kind: "balance",
    },
    navigator_routes: {
        title: "Better Auto Sail",
        on: "On Auto Sail a poor navigator goes from port to port, a good one straight across the ocean with the winds. Your world map has to show the sea in between. The navigator says how many days it should take, and your First Mate warns you if the supplies are too low for that.",
        kind: "balance",
    },
    livelier_seas: {
        title: "Livelier seas",
        on: "Many more fleets are at sea, and they really sail to where they are going. Merchants with an escort are rich. Pirates hunt near their home ports, flee from stronger war fleets, and go after you only if you have a title.",
        kind: "balance",
    },
    market_purse: {
        title: "Markets run out of gold",
        on: "Each market has a limited amount of gold for purchases every month (based on the town's Economy), both total and for separate goods categories.",
        kind: "balance",
    },
    guild_jobs: {
        title: "Better Guild jobs",
        on: "The jobs increase in complexity and rewards based on your fame - you will get longer distance jobs that pay better. At the same time, most jobs no longer require return trips to get the pay.",
        kind: "balance",
    },
    royal_missions: {
        title: "Better missions from your ruler",
        on: "Similar to Better Guild jobs - more interesting and complex jobs. It also allows you one refusal per year without punishment.",
        kind: "balance",
    },
    ruler_ships: {
        title: "Better ships from your ruler",
        on: "Each new title from Squire on brings you a ship from your ruler, a better one the higher the title. Ask for it in the Palace with Ship, then fetch it in the Harbor with Moor.",
        kind: "balance",
    },
    too_much_debt: {
        title: "Too much debt",
        on: "While you owe the bank too much, Guilds give you no jobs and Palaces don't let you in.",
        kind: "balance",
    },
    earned_ships: {
        title: "Bigger ships must be earned",
        on: "Shipyards sell bigger ships once you have enough fame, a title or experience. There are several ways to each ship.",
        kind: "balance",
    },
    dearer_ports: {
        title: "Winning ports for your nation",
        on: `Each port brings you trade fame only the first time.${SUPPORT_COSTS > 1 ? ` And it takes ${SUPPORT_COSTS} times as much gold to win one.` : ""}`,
        kind: "balance",
    },
    market_stock: {
        title: "A Market's stock",
        on: "Each month a Market has only so much of each of its goods, the more the higher its Economy.",
        kind: "experiment",
    },
    market_two_levels: {
        title: "Two price levels",
        on: "Buying makes a Market's own goods dearer, selling lowers what it pays, and neither makes up for the other.",
        kind: "experiment",
    },
    new_ship_full_slots: {
        title: "New ships when all places are taken",
        off: "With 10 ships in the fleet and 30 in the docks the Shipyard refuses, or damages other ships.",
        on: "You can give one in part payment.",
    },
    ship_haggle_esc: {
        title: "Esc while haggling for a ship",
        off: "You buy the ship for the full price.",
        on: "You don't buy it.",
    },
    trade_in_guns: {
        title: "Guns of a ship given in part payment",
        off: "The new ship gets them, but they are useless.",
        on: "They stay what they were.",
    },
    trade_in_record: {
        title: "Ships overwritten by new ones",
        off: "After about 30 ships given in part payment or vanished at sea, a new one overwrites another of yours.",
        on: "Your other ships are safe.",
    },
    trade_in_delivery: {
        title: "A ship in exchange for the finished one",
        off: "Its sailors, guns and cargo are lost, and sometimes the wrong ship is sold.",
        on: "They go to the new ship.",
    },
    gift_ship_place: {
        title: "A place for the ship that waits for you",
        off: "A ship from your ruler that waits in a Shipyard can lose its place in your fleet to another ship. Then it's gone, or you lose one of your ships in a dock.",
        on: "Its place is kept.",
    },
    rename_port_esc: {
        title: "Naming a supply port",
        off: "Afterwards you can find yourself in the street.",
        on: "You stay in the harbor.",
    },
    dice_ties: {
        title: "Ties in the dice game",
        off: "Some ties cost you your bet.",
        on: "You get your bet back, and half of it on top if you tie with one and beat the other.",
    },
    dice_esc_pixel: {
        title: "Dice and the picture of spades",
        off: "Choosing dice changes a pixel of the spades for Black Jack.",
        on: "The picture stays as it is.",
    },
    lesson_price_wrap: {
        title: "Price of lessons",
        off: "With a Charm below 50 they can cost much less, e.g. 4,464 gold.",
        on: "With a Charm below 60 you always pay 60,000.",
    },
    arrest_fine: {
        title: "Fines of hostile rulers",
        off: "Very rich heroes get richer.",
        on: "A ruler always takes four fifths of your gold and savings.",
    },
    false_rumor_south: {
        title: "Wrong positions in rumours",
        off: "A collector's wrong position is always in the south.",
        on: "It can be anywhere.",
    },
    wage_loyalty_wrap: {
        title: "Loyalty of badly paid mates",
        off: "When it falls below 0 it jumps to 100, for good.",
        on: "It stops at 0.",
    },
    crew_loss_negative: {
        title: "Crews that live on another ship's supplies",
        off: "They can all die in one night if the other crew is ill.",
        on: "A healthy crew stays alive.",
    },
    view_speed: {
        title: "Speed of other fleets in View",
        off: "It is wrong, and many fleets seem to be at anchor.",
        on: "You see how fast they really sail.",
    },
    shore_plunder_charm: {
        title: "Plundering with little Charm",
        off: "Below 50 you still lose some, and it can jump from 0 to 254.",
        on: "With 50 or less you lose no more.",
    },
    ashore_after_card: {
        title: "Where the party waits ashore",
        off: "When you look at a discovery in Info, the party moves to that village.",
        on: "It stays where it is.",
    },
    wind_reroll_every_tick: {
        title: "Storms after saving or loading",
        off: "After you save, load or sleep in the Lodge, wind and weather change every 20 minutes until midnight, and a storm does its damage 12 times as often.",
        on: "Always every four hours.",
    },
    missing_ship_name: {
        title: "Which ship is missing",
        off: "Your mate often names the wrong one.",
        on: "The right one.",
    },
    permit_as_marque: {
        title: "A pirate with a Tax Free Permit",
        off: "After a battle Portugal's permit counts as a letter of marque.",
        on: "It doesn't.",
    },
    duel_beats_all: {
        title: "A duel that beats your ally",
        off: "When you win the battle by a duel, every other fleet in it is gone, even your ally's.",
        on: "Only the fleet of the commodore you have beaten.",
    },
    duel_armour_wrap: {
        title: "Heavy armour in duels",
        off: "Some moves make you invulnerable, e.g. in Crusader Armor a Parry after a Slash or a Strike.",
        on: "No armour does that.",
    },
    duel_armour_sum: {
        title: "Two armours at once",
        off: "With 20 items, Joao's story can take the armour that you wear. Bought again, it counts together with your next one, and if both are heavy, every hit hurts far more.",
        on: "Only your best armour counts.",
    },
    duel_helper_free: {
        title: "A duel against the enemy's helper",
        off: "If you lose it, his ship loses its crew, as if you had won.",
        on: "If you lose it, you lose the battle.",
    },
    flee_right_edge: {
        title: "Where ships flee to",
        off: "Often to a shore, where they can't get away.",
        on: "To the nearest edge with open sea.",
    },
    plan_changes_orders: {
        title: "Plan in a battle",
        off: "Closing Plan with Esc makes your ships stop attacking.",
        on: "Only what you have chosen there changes.",
    },
    course_step_back: {
        title: "Taking back a step in a battle",
        off: "Your flagship still sails the step that you took back.",
        on: "It sails the course that you see.",
    },
    order_lost_ship: {
        title: "Targets where a ship was lost",
        off: "Your ships can make for the ship that sank there, not for the one that you see.",
        on: "They attack the one that you see.",
    },
    boarder_without_crew: {
        title: "A boarder without a crew",
        off: "A ship that loses its last sailors while boarding stays, and others go on hunting it.",
        on: "It is a wreck.",
    },
    pirate_shot_setup: {
        title: "The shots of pirates",
        off: "Four of the ten pirates have as few as merchants.",
        on: "All have as many as war fleets.",
    },
    crewless_flagship: {
        title: "A flagship without a crew",
        off: "The enemy's flagship can be an empty ship, and you win at once.",
        on: "It always has a crew.",
    },
    combat_share: {
        title: "How many sailors fight",
        off: "The lookouts fight, too, usually twice as many men as you see in Crew.",
        on: "As many as you see in Crew.",
    },
    surrender_share: {
        title: "Surrender to a war fleet",
        off: "They say two thirds of your gold and cargo, but take one.",
        on: "They take two.",
    },
    escaped_not_captured: {
        title: "Capturing ships that have escaped",
        off: "After a victory you can also take ships that have fled, if you see the place where they left the battle.",
        on: "Only ships that are still there.",
    },
    storm_sound_lost: {
        title: "The sound of a storm",
        off: "It is gone after something strange has happened at sea.",
        on: "You hear it again.",
    },
    port_seizure: {
        title: "Nations take ports from each other",
        off: "They never do.",
        on: "A nation can conquer the ports of a weaker one that it blockades, e.g. Turkey those of Italy.",
    },
    hunt_hero: {
        title: "Nations hunt you",
        off: "They never do.",
        on: "Once you have a title, a nation that hates you sends its warships after you.",
    },
    rival_growth: {
        title: "The leader of the pirates",
        off: "Antonio Khan stays as he is while your other rivals grow with you.",
        on: "He grows, too.",
    },
    fleets_by_power: {
        title: "New ships for each nation",
        off: "All nations get them by Portugal's power.",
        on: "Each nation by its own.",
    },
    commander_ships: {
        title: "Fleets without enough ships",
        off: "A fleet with only one ship gets a new commander.",
        on: "Only one with four or five ships.",
    },
    battle_nations: {
        title: "Battles between nations",
        off: "After a battle the wrong nations often like each other less.",
        on: "The two that have fought.",
    },
    defector_helpers: {
        title: "Friends and enemies after you have changed sides",
        off: "After Defect the fleets of your old nation go on helping you, and its enemies go on hunting you. Your new nation doesn't count.",
        on: "Your present nation's fleets help you, and its enemies may hunt you.",
    },
    pirates_merchants: {
        title: "Pirates attack merchants",
        off: "Those who are after merchants attack warships, too.",
        on: "Only merchants.",
    },
    merchant_gives_up_fame: {
        title: "Fame for merchants who give up",
        off: "A weak merchant gives up as often as you attack him, and you get Piracy Fame each time.",
        on: "Only once a month for the same fleet.",
    },
    pirates_target: {
        title: "Whom the pirates choose",
        off: "Often not the richest of their enemies.",
        on: "The richest one.",
    },
    fleets_in_streets: {
        title: "Fleets near your port",
        off: "While you are in town, some end up on land.",
        on: "They keep to the sea.",
    },
    fleet_no_way_heading: {
        title: "Fleets that find no way",
        off: "They jump to the south when land is in their way.",
        on: "They don't.",
    },
    chart_far_south: {
        title: "The Chart in the far south",
        off: "The game can hang if you open it at the southern edge of the world.",
        on: "It opens there, too.",
    },
    waypoint_corner: {
        title: "Fleets that leave your part of the sea",
        off: "They turn back, and can't get away until you have gone.",
        on: "They sail on.",
    },
    auto_sail_no_way: {
        title: "Auto Sail into unknown waters",
        off: "If your first mate knows no way, he sails off in a wrong direction.",
        on: "The fleet stays where it is.",
    },
    auto_sail_stuck: {
        title: "Auto Sail around coasts",
        off: "The fleet can get stuck at a coast, and never arrives.",
        on: "It finds its way around.",
    },
    cargo_speed_wrap: {
        title: "Ships with much cargo",
        off: "With more than 327 units a ship is as fast as an empty one.",
        on: "The more it carries, the slower it is.",
    },
    retirement_date_text: {
        title: "The last day of the game",
        off: "The text at the end says 1554.",
        on: "It says 1553.",
    },
    book_page_wait: {
        title: "The pages of the book at the end",
        off: "Each stays for 0 to 4 seconds, by chance.",
        on: "For 2 to 11 seconds, a short one longest.",
    },
    title_music_again: {
        title: "Music in the title menu",
        off: "After a game in which BGM is off, the title menu is silent, too.",
        on: "It always has its music.",
    },
    launcher_beep: {
        title: "The beep at the start",
        off: "The game beeps.",
        on: "It is silent.",
    },
    bank_small_deposit: {
        title: "Small deposits",
        off: "With 1,000 gold or less you can't deposit any.",
        on: "The bank takes any amount.",
    },
    market_same_goods: {
        title: "More of the same goods",
        off: "A ship with five kinds of goods takes nothing more.",
        on: "It can take more of the kinds that it has.",
    },
    locate_price: {
        title: "The price of Locate",
        off: "It costs 20,000 gold, but exactly 20,000 aren't enough.",
        on: "They are enough.",
    },
    rumor_villages: {
        title: "The collectors' rumours",
        off: "About half of the villages never come up.",
        on: "They can be about any village.",
    },
    january_jobs: {
        title: "The Guild's jobs in January",
        off: "They are the same every year.",
        on: "They change from year to year, as in the other months.",
    },
    jobs_while_ruler_waits: {
        title: "The Guild's jobs while the ruler waits",
        off: "They stay the same until you have seen the ruler.",
        on: "They change from day to day.",
    },
    debtor_named_first: {
        title: "The debtor before the Bank has named him",
        off: "Until the Bank has told you who your debtor is, a stranger counts as him, and pays you up to 7,000,000 gold if you meet him.",
        on: "Nobody owes anything until the Bank has told you who it is.",
    },
    job_person_exists: {
        title: "Jobs about people who are gone",
        off: "The Bank or the Guild can send you to a captain whom you have already beaten. He isn't in any port, so you can't do the job.",
        on: "They only send you to people who are there.",
    },
    own_story_first: {
        title: "A job that locks you in a port",
        off: "Where a job or a mission has something to say in a building, your own story waits. In five places it then never goes on, and the Harbor doesn't let you leave.",
        on: "Your own story comes first, and the job waits for your next visit.",
    },
    story_gifts: {
        title: "Stories that take your items",
        off: "A gift can replace something that you carry. For Poseidon's Staff Joao loses the last of his 20 items, even an armour that he wears.",
        on: "Gifts go onto a free place, and with 20 items Pietro waits with the staff until you have room.",
    },
    duchess_gold: {
        title: "The Duchess and Pietro's money",
        off: "When she hires him, his gold becomes 5,000, even if he has more, and savings in the bank are gone.",
        on: "She gives him what is missing to 5,000 gold. He keeps everything that he has.",
    },
    story_opens_palace: {
        title: "Ali without a title in Istanbul",
        off: "The Sultan sends for Ali, but without a title the guard doesn't let him in, and he can't leave Istanbul before he has been there.",
        on: "The guard lets him in.",
    },
    discovery_mission_left: {
        title: "The ruler's wish for discoveries",
        off: "The ruler can ask for more than there is left in the world.",
        on: "Only if enough are left. If not, he wants a treasure.",
    },
    treasure_map_once: {
        title: "The map of a treasure that you have found",
        off: "After you have dug up your ruler's treasure, the guest in the Pub sells you its map again for 1,000 gold.",
        on: "He doesn't sell it a second time.",
    },
    catalina_ending_pirates: {
        title: "The last battle of Catalina's story",
        off: "Once she has fought against Martinez's ships, a victory over anybody ends her story, even over a merchant.",
        on: "Only a victory over his ships ends it.",
    },
    treasure_search_ends: {
        title: "The ruler's wish for a treasure",
        off: "The game can hang when no treasure is left.",
        on: "Then the ruler wants discoveries.",
    },
    treasure_map_crosses: {
        title: "One cross on a treasure map",
        off: "Every village on the map has one.",
        on: "Only the right place.",
    },
    hidden_ports_unmentioned: {
        title: "Hidden ports stay unnamed",
        off: "People talk about Sakai, Nagasaki and Changan, and send you there, while Joao's or Ernst's story hides them.",
        on: "Nobody mentions them until they can be found.",
    },
    rumor_fake_kept: {
        title: "A rumour for a month",
        off: "Asking a collector again and again shows which position is the right one.",
        on: "The collector sticks to one until the next month, even to a wrong one.",
    },
    blackjack_sequence: {
        title: "Queen, king and ace in Black Jack",
        off: "They are a sequence only with the ace of the next suit.",
        on: "With the ace of their own suit.",
    },
    pub_palette: {
        title: "Colours in the Pub",
        off: "They are wrong after Recruit Crew, until you leave.",
        on: "They are right again at once.",
    },
    defect_ships: {
        title: "Ships after Defect",
        off: "Your new ruler can have some left for you from before, all Balsas.",
        on: "None are waiting for you.",
    },
    buy_goods_advance: {
        title: "The advance for Buy Goods",
        off: "Always 10,000 gold, even for goods worth 1,000.",
        on: "What the goods cost, at most 10,000 gold.",
    },
    transport_given_up: {
        title: "Goods that never arrive",
        off: "If you give up Transport Goods or come too late, you keep the head trader's goods for nothing.",
        on: "You have to pay for them. The head trader tells you how much before you give up.",
    },
    market_rise_wrap: {
        title: "Large purchases and the prices",
        off: "After a very large deal they may hardly change.",
        on: "The more you buy or sell at once, the more they change.",
    },
    helm_shown_red: {
        title: "Too few at the helm in red",
        off: "Nothing shows that a ship has too few.",
        on: "The number is red below the Minimum Crew, which makes a ship slower.",
    },
};

/** A part of the list of fixes, as the settings show it. */
export interface FixGroup {
    readonly title: string;
    /** Those that change how the game plays, so that somebody could prefer the original; what changes most comes first. */
    readonly main: readonly OptionId[];
    /** Those that nobody needs to think about: clear mistakes without much effect, then what only looks or sounds wrong. The settings show them when asked. */
    readonly small: readonly OptionId[];
}

/** All options without a `kind`, each of them once. */
export const FIX_GROUPS: readonly FixGroup[] = [
    {
        title: "Economy",
        main: ["market_rise_wrap", "buy_goods_advance", "transport_given_up", "haggle_hero_skill", "market_same_goods", "arrest_fine", "lesson_price_wrap", "dice_ties", "bank_small_deposit", "locate_price"],
        small: ["market_rate_specialty", "blackjack_sequence", "bank_repay_extra_key", "dice_esc_pixel"],
    },
    {
        title: "Ships, shipyard and harbor",
        main: ["new_ship_full_slots", "trade_in_delivery", "trade_in_guns"],
        small: ["gift_ship_place", "trade_in_record", "ship_haggle_esc", "rename_port_esc", "nominal_speed_sails", "ship_table_left"],
    },
    {
        title: "Crew and mates",
        main: ["hire_high_rank", "wage_loyalty_wrap", "wages_in_tens", "helm_shown_red"],
        small: ["recruit_rich", "crew_split_rounding"],
    },
    {
        title: "Sailing",
        main: ["auto_sail_stuck", "cargo_speed_wrap", "wind_reroll_every_tick", "crew_loss_negative", "shore_plunder_charm"],
        small: ["auto_sail_no_way", "port_destination_tiles", "chart_far_south", "ashore_after_card", "view_speed", "panel_power_tacking", "sprites_after_menu", "missing_ship_name", "storm_sound_lost"],
    },
    {
        title: "Battles and duels",
        main: ["plan_changes_orders", "combat_share", "escaped_not_captured", "merchant_gives_up_fame", "duel_armour_wrap", "crewless_flagship", "duel_helper_free", "duel_beats_all", "surrender_share", "pirate_shot_setup", "flee_right_edge", "permit_as_marque"],
        small: ["course_step_back", "order_lost_ship", "boarder_without_crew", "duel_armour_sum", "dbcs_colon"],
    },
    {
        title: "Nations, pirates and other fleets",
        main: ["hunt_hero", "port_seizure", "pirates_merchants", "pirates_target", "rival_growth", "fleets_by_power", "commander_ships", "battle_nations", "defector_helpers", "defect_ships"],
        small: ["waypoint_corner", "fleets_in_streets", "fleet_no_way_heading"],
    },
    {
        title: "People and stories",
        main: ["story_gifts", "debtor_named_first", "snr_e9_flag_clear", "hidden_ports_unmentioned", "rumor_villages", "rumor_fake_kept", "treat_rumor_wrap", "false_rumor_south", "january_jobs", "jobs_while_ruler_waits", "discovery_mission_left", "treasure_search_ends"],
        small: ["own_story_first", "duchess_gold", "catalina_ending_pirates", "story_opens_palace", "item_shop_night_greeting", "waitress_far_goods", "treasure_map_once", "job_person_exists", "waitress_job_texts", "fortune_duke_rank", "snr_e7_negative_gold", "book_page_wait"],
    },
    {
        title: "Time, items and texts",
        main: ["leap_year", "last_item_again", "treasure_map_crosses", "title_music_again", "launcher_beep"],
        small: ["instrument_without_mates", "any_key_lost", "equip_extra_key", "pocket_watch_time", "retirement_date_text", "text_first_letter", "printf_sign_padding", "pub_palette"],
    },
];

/** A topic in the list of conveniences, as the settings show it. */
export interface ConvenienceGroup {
    readonly title: string;
    readonly options: readonly OptionId[];
}

/** Each of them once, but for `auto_save`, which is with the saved games. */
export const CONVENIENCE_GROUPS: readonly ConvenienceGroup[] = [
    { title: "Number pad", options: ["number_pad_enter", "pad_present_amount", "pad_bookkeeper_offer", "pad_last_bet"] },
    { title: "Menus and lists", options: ["menus_remember", "items_sorted"] },
    { title: "Trade and jobs", options: ["market_rate_one_page", "bookkeeper_two_ports", "job_goods_hint", "journal_jobs", "halved_fame"] },
    { title: "Ships and mates", options: ["figurehead_question", "captains_without_jobs", "lookouts_shown_red"] },
    { title: "Sailing and maps", options: ["auto_sail_by_name", "village_destination", "chart_port_names", "map_scroll", "wheel_position"] },
    { title: "Discoveries", options: ["search_shows_found", "charted_share"] },
    { title: "Battles and duels", options: ["quick_battles", "escape_without_fighters", "panel_shows_ship", "enemy_number_colors"] },
];

/**
 * Switch an option on or off. Only the host calls this, at an input read (architecture.md 8.4), so replays stay exact. Game
 * code must never call it.
 */
export function setOption(id: OptionId, value: boolean): void {
    if (value) {
        on.add(id);
    } else {
        on.delete(id);
    }
}
