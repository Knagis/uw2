# Fixes

What each option under **Fixes** in the settings (F9) corrects, in the same order as there.

- **Off** is what the original does, with its mistake.
- **On** is what the game does with the fix.
- **Why** is there where the code alone doesn't show that it's a mistake.
- **Also** is anything else that you may notice.
- **Applies** says from when on it counts, if that isn't at once.

The word under each title is the option's name in the code (`src/game/main_exe/options.ts`); searching for `opt.` and that name finds the place where it counts. *Small* marks fixes that hardly change how the game plays; the settings show them only when asked.

Most of the fixes are for plain mistakes in the code: a number that doesn't fit, the wrong variable, a check that is missing. Three more rules say what counts as one:

- **The texts count.** Where a text of the game clearly says something else than the code does, the text is right and the code is wrong.
- **You must never get stuck.** Where the original can lock you in, the fix opens a way out, even if each part of the code does what it was written for.
- **No surprises.** The same thing works in the same way each time. The game doesn't ask for a key in one place that it doesn't ask for in another one like it, and nobody sends you where there is nothing for you.

What the formulas mean:

- `random(n)` is a whole number from 0 to n - 1, each with the same chance.
- `/` leaves the rest out: `7 / 2` is 3.
- `minimum(a, b)` is the smaller of the two, `maximum(a, b)` the larger one.
- **16 bits:** most numbers of the original have 16 bits. What doesn't fit is cut off: of 65,536 nothing is left, of 75,600 it's 10,064. Read with a sign, the same bits are -32,768 to 32,767, so 32,768 becomes negative. Read without one, a negative number becomes a very large one: -1 is 65,535. Many of the mistakes below come from that.
- A **step** of the time is 20 minutes of the game, 72 make a day.
- **Tiles:** On the map at sea a ship, a port and a village are each 2 x 2 tiles large. You see 24 x 24 tiles at a time.

Many fixes draw more or fewer random numbers than the original, or draw them at another time. So the same saved game can go on differently with and without them. That is not repeated below.

## Economy

### Large purchases and the prices
`market_rise_wrap`

- **Off:** A purchase for `cost` gold raises the price level of its category by `minimum(cost / (Economy + 500), 10)` and those of all categories by `minimum(cost / 1000, 3)`. But only the lowest 16 bits of `cost` count: 65,536 gold raise nothing, 75,600 count as 10,064. When you sell, the second of the two has the same mistake.
- **On:** All of `cost` counts.
- **Also:** The bounds of 10 and 3 stay, so what one deal can do is limited as before.

### The advance for Buy Goods
`buy_goods_advance`

- **Off:** The head trader should advance what the goods cost, at most 10,000 gold. But the script has only one byte for the number that it compares with, so the check is `cost > 16` instead of `cost > 10000`, and the advance is always 10,000. The payment at the end contains it once more: a hero without a title gets 21,000 gold in all for goods worth 1,000, and keeps the 10,000 if he is too late.
- **On:** `minimum(cost, 10000)`. By title the jobs then bring 3,000 gold in all (up to Squire), 15,000 (Knight to Baron) or 40,000 (from Viscount on).
- **Also:** No effect on the jobs of "Better Guild jobs" (Balance), which have an advance of their own.
- **Applies:** with the next offer of a head trader.

### Goods that never arrive
`transport_given_up`

- **Off:** If you give up Transport Goods, you lose a tenth of your trade fame. If you are too late, you lose a fifth in the port where the goods should go, and nothing in the port where they were loaded. Nobody asks for the goods. You can keep them, or the gold that you got for them.
- **On:** Each unit that hasn't arrived costs you the highest of three prices: the usual one in the first port, the usual one in the other port, and what the Market where you are pays that day. The head trader names the sum before you give up. What you don't have with you is taken from your account at the bank, and the rest becomes a loan.
- **Why:** This closes a clear loophole: you could take the goods, sell them and keep the gold, for a tenth of your trade fame or for nothing.
- **Also:** With "Better Guild jobs" it is always so.

### Negotiation in the market
`haggle_hero_skill`

- **Off:** At your first offer that is too low the game asks whether you know Negotiation. If not, it looks at your Bookkeeper and overwrites its pointer to you with that to him. So at the next offer his Negotiation counts, and one with Negotiation but without Accounting gets you the lowest price at the second try.
- **On:** Only your own counts, at each offer.
- **Also:** With "More distinct chief mates" (Balance) the Bookkeeper's counts from the first offer on.

### More of the same goods
`market_same_goods`

- **Off:** A ship has five places for goods. The Market only looks for an empty one, so a ship with five kinds takes nothing more, not even of a kind that it carries. If that is so for every ship with room, the Market doesn't open at all.
- **On:** A place with the same goods is good, too. The Market opens whenever a ship has room.
- **Why:** Your First Mate says "we've got too many kinds of goods". More of a kind that is on board already is no new kind.

### Fines of hostile rulers
`arrest_fine`

- **Off:** A ruler who has you arrested takes 4/5 of your gold and of your account: `gold - 4 x gold / 5`. But `4 x gold` has 32 bits with a sign, so from 536,870,912 gold on it is negative, and you get some hundred millions. And a debt of which the fifth can't be divided by 100 becomes 256 gold smaller: of -950 it leaves +66 instead of -190.
- **On:** 1/5 of both is left, whatever the numbers are.
- **Why:** The ruler says that he will "seize a mere 4/5 of your fortune".

### Price of lessons
`lesson_price_wrap`

- **Off:** Lessons in Cartography, Celestial Navigation and Gunnery cost `minimum(100 x (5000 / (Charm / 5 + 1) + 200), 60000)` gold. But the product is cut to 16 bits before it's compared with 60,000. With a Charm from 5 to 49 it doesn't fit, so the price is anything from 4,464 (45 to 49) to 55,528.
- **On:** It's compared first. Up to a Charm of 59 the price is 60,000, with 60 it's 58,400, with 100 43,800.

### Ties in the dice game
`dice_ties`

- **Off:** If all three hands are of the same rank, the result isn't set in some cases, and that counts as lost: all three have nothing; all three have the same pair; all three have three or four of a kind, and yours are the same as those of the second opponent.
- **On:** All three equal: you get your bet back. You tie with one and beat the other: 1.5 times your bet. With two pairs each, the right opponent speaks and throws first in the next round.

### Small deposits
`bank_small_deposit`

- **Off:** The check for having no gold is `gold <= 1000` instead of `gold <= 0`.
- **On:** `gold <= 0`: any amount can be deposited.
- **Why:** The bank says "You don't have any gold to deposit." With 1,000 gold that isn't true.

### The price of Locate
`locate_price`

- **Off:** Locate costs 20,000 gold, but the cartographer's check is `gold > 20000` instead of `gold >= 20000`. With exactly 20,000 you don't have enough.
- **On:** `gold >= 20000`.

### Specialties in Market Rate
`market_rate_specialty` · *small*

- **Off:** For the specialty of a port "Sells at" should ask for the price of the Market's last place. It takes the number of the goods for the number of the place. For the goods 0 to 8 (spices, Tobacco, Tea, Coffee) there is such a place, with something else in it. In ten ports (Hormuz, Goa, Ternate, ...) the price is wrong, e.g. in Banda that of Coral for Nutmeg.
- **On:** It shows the price that Buy Goods asks. That one was always right.

### Queen, king and ace in Black Jack
`blackjack_sequence` · *small*

- **Off:** A "sequence in the same suit" is three cards whose numbers in the pack follow each other, and in each suit the ace has the lowest number. So queen and king go with the ace of the next suit, not with their own. In the last suit they go with none.
- **On:** The ace also comes after the king of its own suit. With the ace of the next suit it's an ordinary 21.
- **Why:** The dealer calls it "Sequence in the same suit". The ace of the next suit isn't in the same one.

### Paying back a debt
`bank_repay_extra_key` · *small*

- **Off:** After its last words in Repay the bank waits for a key twice.
- **On:** Once.

### Dice and the picture of spades
`dice_esc_pixel` · *small*

- **Off:** Esc, which ends the choice of the dice to hold, is also taken for the number of a die. That turns one pixel behind the table of the dice from black to blue or back: it belongs to the picture of spades for Black Jack.
- **On:** Esc is no die.

## Ships, shipyard and harbor

### New ships when all places are taken
`new_ship_full_slots`

- **Off:** With 10 ships in the fleet and 30 in the docks the Shipyard should take one of yours in part payment. But it checks a number that the last list on the screen has left in memory. Nearly always it only says that you can't have more ships. If it does take one, e.g. after you have looked at used ships, the new ship gets the record (name and size) of another ship of yours, the old captain stays the captain of no ship, and a used ship that you buy before the new one is finished is written over the data of four ports.
- **On:** If no place is free, you choose the ship that it takes, and a new flagship if it is yours. Its record and its captain are free again.

### A ship in exchange for the finished one
`trade_in_delivery`

- **Off:** When the Shipyard hands over a ship that it has built and takes an old one for it, it moves sailors, guns and cargo from the old ship to the old ship, so they are sold with it. And it closes the gaps in the list of your docked ships before it looks up which one it sells. If there was a gap before the old ship, it sells the next one in the list instead.
- **On:** Sailors, guns and cargo go to the new ship as far as there is room, and you can share out the rest of the cargo. The ship is sold before the list is closed up.

### Guns of a ship given in part payment
`trade_in_guns`

- **Off:** With a used ship you get the guns of the one that you give, but not their kind. It's "None" then: weight, range and strength are 0.
- **On:** The kind goes along.
- **Applies:** with the next ship that you buy. Guns that are "None" already stay so.

### A place for the ship that waits for you
`gift_ship_place` · *small*

- **Off:** A ship that waits in a Shipyard, e.g. one from your ruler, has a place in your fleet with the status "being built". But when the game counts your ships, it leaves it out. With nine others Moor > Commission writes a docked ship over it. A captured ship or another one from the ruler can go to the eleventh place, which is that of the first ship in the docks.
- **On:** It counts as one of the ten. If such a ship has lost its place already, the Shipyard where it was waiting finds it in the docks.

### Ships overwritten by new ones
`trade_in_record` · *small*

- **Off:** The game has 40 records for the names and sizes of your ships. That of a ship that is given in part payment for a used one, or that vanishes at sea, is never marked as free. When all 40 are taken, each new ship gets record 0, which may be that of another ship of yours.
- **On:** The record is free again at once. What was overwritten before stays so.

### Esc while haggling for a ship
`ship_haggle_esc` · *small*

- **Off:** If you say NO to the price and then press Esc at "how much are ye willing to spend?", you buy the ship for the full price.
- **On:** You don't buy it, as in the Market.

### Naming a supply port
`rename_port_esc` · *small*

- **Off:** Rename Port returns nothing, but the Harbor takes what is left in a register for "has set sail". After Esc, or Enter without a name, you find yourself in the street, and with a mouse driver always.
- **On:** You are in the Harbor's menu again.

### Speed in Ship Info
`nominal_speed_sails` · *small*

- **Off:** How good the sails are is looked up in a table with a row for each kind of sails, but with the number of the ship's **type**. So Ship Info and Assign Crew show a Kansen with 6 in place of 8, a Hansa Cog with 8 in place of 9, a Full-rigged Ship with 8 in place of 10, and a Brigantine, Pinnace, Sloop or galley with 10 in place of 8.
- **On:** It's looked up with the kind of the ship's sails, for wind from behind.
- **Also:** Fleet Info and the panel at sea show the slowest ship by the same numbers, which can be another one now. How fast ships really sail was always right.

### The table of ships goes away
`ship_table_left` · *small*

- **Off:** The table of your ships isn't a window. After Transfer Cargo, Scrap, Assign Crew, Transfer Crew, Change Captain and Change Job Duty nobody removes it, and it stays behind the menu until that closes.
- **On:** It's removed when the item is over.

## Crew and mates

### Mates for a famous hero
`hire_high_rank`

- **Off:** Somebody comes with you if `random(20) + his worth < your worth + your worth x title / 10`. The worth is (Navigation Level + Battle Level) x the ability in which he is best, his and yours. `your worth x title` is cut to 16 bits with a sign, so from 32,768 on your title counts against you. A Duke whose levels add up to 45 can hire fewer people than somebody without a title.
- **On:** The product has 32 bits.

### Loyalty of badly paid mates
`wage_loyalty_wrap`

- **Off:** Each month a mate's loyalty becomes `minimum(loyalty + wages / 5 + your Leadership - his best ability, 100)`. The result is compared with 100 without a sign, so a negative one counts as very large, and he gets 100. Somebody with 100 is left out from then on: he stays as loyal as can be for good.
- **On:** A negative result becomes 0. So you have to pay your mates better, or they leave.
- **Why:** A hint in the towns says "Underpaid mates can't help but feel disloyal."
- **Applies:** at the end of the month. Who has 100 already keeps it.

### Raises that nobody gets
`wages_in_tens`

- **Off:** After a raise a mate's loyalty grows by `(what you typed - what he got) / 5`, but his wages are kept as `what you typed / 10`. With 109 in place of 100 he still gets 100, and likes you more by 1, each time.
- **On:** What you typed is rounded down to tens for both.

### Too few at the helm in red
`helm_shown_red`

- **Off:** The number of sailors at the helm always has the same colour, also when it is too small.
- **On:** It is red if `helm % x sailors < 100 x Minimum Crew`, which is when the ship gets slower: in Assign Crew, the table of the fleet, Ship Info, the crew's card in the Pub, and Harbor > Sail.
- **Why:** A hint in the towns says "When you don't have enough crew assigned for navigation, its number will be shown in red."

### Recruiting with a lot of gold
`recruit_rich` · *small*

- **Off:** For how many sailors your gold is enough, `gold / price`, is cut to 16 bits. With gold for 65,546 of them you can recruit 10. It takes some 400,000 gold, and then it happens about once in 300 visits.
- **On:** The number is not cut.

### The sailors that Crew shows
`crew_split_rounding` · *small*

- **Off:** Crew shows `helm % x sailors / 100` and `lookout % x sailors / 100`, both rounded down, and all others for combat, even with 0 %. 16 sailors with 74, 26 and 0 % are shown as 11, 4 and 1. But what counts are the percentages, rounded down each time: the last one never fights.
- **On:** Who is left over goes where the rounding has cut off most: 12, 4 and 0. And these numbers count: in battles, for the speed and on lookout.
- **Why:** The numbers in Crew are what the game tells you about your sailors. They show one for combat where nobody fights.

## Sailing

### Auto Sail around coasts
`auto_sail_stuck`

- **Off:** The fleet steers straight for its next goal, and looks for the way again only when it has got there. If a current or a turn has brought it to where a coast is in between, it runs into it for ever, e.g. off Newfoundland. And the way around a coast is only looked for in the 72 x 72 tiles around the fleet. If it leaves them, there is none, and the fleet stops: south of Australia, off the Antarctic, below Belgrade. 22 of 120 voyages between two ports chosen by chance never ended.
- **On:** It looks for the way again as soon as land is on the line to its goal, and where there is none in those 72 x 72 tiles, on a chart of the whole world.
- **Why:** A hint in the towns says "It's convenient to use the 'Auto Sail' command to sail to a port you have visited before." On these voyages you never get there.
- **Also:** Only your own fleet, also on the way to a place chosen with Set Destination (there without the chart). A fleet that is stuck goes on.

### Ships with much cargo
`cargo_speed_wrap`

- **Off:** The speed of a ship is multiplied by `minimum(180 - 100 x load / capacity, 150)` percent. `100 x load` is cut to 16 bits with a sign, so from a load of 328 on (cargo, sailors and guns) nearly every ship gets the 150 % of an almost empty one. The same with more than 1.8 times what it can carry, because the minimum is taken without a sign.
- **On:** The formula holds for every load, and the result is never below 0. A full ship gets 80 %, about half as much as an empty one, so large ships with much cargo need more days, water and food.

### Storms after saving or loading
`wind_reroll_every_tick`

- **Off:** Wind and weather change, and a storm does its damage, if `step % 12 == 0`, every four hours. But on a day that didn't begin at midnight, because you have saved, loaded or slept in the Lodge, they do so in **every** step until midnight: 12 times as often.
- **On:** Every four hours on all days.

### Crews that live on another ship's supplies
`crew_loss_negative`

- **Off:** On a ship with a morale below 20 `(20 - morale) x crew / 100 + 1` sailors die in a night. Whether they do goes by the ship whose supplies they live on, how many by their own morale. If that is above 20, the number is negative, counts as very large, and the **whole crew** dies.
- **On:** With a morale of 20 or more nobody dies.

### Plundering with little Charm
`shore_plunder_charm`

- **Off:** Plundering a village costs `minimum(Charm - 50, 2)` points of Charm, without a sign. With less than 50 the difference is negative and counts as very large, so you lose 2 as well. From 0 or 1 it jumps to 254 or 255, because it's kept in a byte.
- **On:** With 50 or less you lose none.

### Auto Sail into unknown waters
`auto_sail_no_way` · *small*

- **Off:** If no way to the port goes through waters where you have been, the route still gets a next point, from memory behind the table of points. The fleet sails off in a wrong direction for some hours or days, and stops at a coast.
- **On:** It stays where it is, and the destination is forgotten.

### A port as the destination
`port_destination_tiles` · *small*

- **Off:** A port is 2 x 2 tiles large, but key 5 at sea compares the place exactly with its upper left one. On the other three the destination is that tile of land: the fleet sails towards it until the coast stops it, and nobody asks about the port.
- **On:** Each of the four tiles is the port.
- **Why:** A port should be the same port on each of its tiles.

### The Chart in the far south
`chart_far_south` · *small*

- **Off:** If you open Info > Chart in the last 24 rows of tiles of the world, the frame begins half outside of it. Enter at once draws a row of the map that doesn't exist, with the variables behind the table for "known" areas. Where one of their bits is set, the game unpacks a part of the map file that isn't there, and hangs for hours.
- **On:** The frame begins 24 tiles higher.

### Where the party waits ashore
`ashore_after_card` · *small*

- **Off:** The game has only one variable for the village where your party waits and for the discovery that it shows. A card in Info > Discovery writes into it, and Go Ashore then leads to that village, wherever it is.
- **On:** The card puts back what was there.

### Speed of other fleets in View
`view_speed` · *small*

- **Off:** View hands over the strength of the wind as its direction and the other way round, and the same for the current. So it shows a wrong speed. A wind towards the north is direction 0, which it takes for no wind: then every fleet "is at anchor".
- **On:** They are in the right order. It shows how fast the fleet really sails.

### Power and Tacking at sea
`panel_power_tacking` · *small*

- **Off:** The panel on the left shows the Tacking of the slowest ship under "Power", and its Power under "Tacking".
- **On:** Each bar is under its own name. The fleet sails as before.

### Ships and people after a menu
`sprites_after_menu` · *small*

- **Off:** When a menu closes, the view is drawn again without the fleets at sea or the people in a town. They come back with the next step, so they blink.
- **On:** They are drawn at once.

### Which ship is missing
`missing_ship_name` · *small*

- **Off:** When a ship gets lost at sea, your mate takes its place in the fleet for the number of its record. He names the right one only as long as no ship was ever sold or moved.
- **On:** He looks up the record of the ship in that place.

### The sound of a storm
`storm_sound_lost` · *small*

- **Off:** If something strange happens during a storm (a kraken, a tornado, ...), the scream uses the storm's sound channel. The storm goes on without its sound.
- **On:** You hear it again afterwards.

## Battles and duels

### Plan in a battle
`plan_changes_orders`

- **Off:** When you leave Plan, its settings for Escape, Defend and Chase replace those of all your other ships, also if you haven't touched them. Plan shows the orders of your flagship, which begin without Chase. So if you only look at Plan and press Esc, none of your ships attacks any more.
- **On:** Only the settings that you have changed in this visit go to the ships.
- **Why:** Looking at something and pressing Esc shouldn't change anything.

### How many sailors fight
`combat_share`

- **Off:** On your ships `100 - lookout - helm` percent of the sailors should fight. But the game asks for the lookouts of the ship with the number `helm`, not of this ship. With 50 % at the helm that is a byte behind the table, normally 0: so the lookouts fight as well, with 25 % on lookout twice as many as you see in Crew. From 52 % at the helm on it can be a letter from the name of one of your ships, and the result, kept in a byte, can be up to 255 %.
- **On:** The lookouts of the ship itself. As many fight as you see in Crew. Battles are harder, and it is worth moving the lookouts to combat before a battle.
- **Why:** The lesson about Assign Crew says "'Lookout' is for watching the horizon, and 'Combat' is for battles."
- **Applies:** with the next battle.

### Capturing ships that have escaped
`escaped_not_captured`

- **Off:** After a victory you can take every enemy ship with `durability > 0` whose hex is in view: 13 x 12 hexes, with your flagship in the middle unless it is near the edge of the map. Whether a ship has left the battle isn't checked, so you can also take one that has escaped there.
- **On:** Not those that have left.
- **Also:** A ship out of view can't be taken in either case, even if it is still in the battle. You also get only the part of the goods that the ships in view carry.

### Fame for merchants who give up
`merchant_gives_up_fame`

- **Off:** A merchant gives up at once if `1.5 x his strength < yours`. That counts as an enemy who has fled and brings at least 200 piracy fame. His fleet sails on as it was, so you can do it again at once.
- **On:** The same fleet brings this fame only once in a calendar month. Your relations with its nation still suffer each time.
- **Why:** This closes a clear loophole: you could attack the same weak merchant again and again, and get 200 piracy fame or more each time without a battle.

### Heavy armour in duels
`duel_armour_wrap`

- **Off:** A strike is warded off if `random(100) <= 2 x (2 x move + 5) x (4 - previous move) - armour / 2`, with the moves of whoever is hit. Below 0 the right side counts as a very large number, because the comparison has no sign, so no strike hits any more: in Crusader Armor (70) with Parry after Slash or Strike and Block after Strike, in Errol's Plate (55) with Parry after Strike.
- **On:** The comparison has a sign: below 0 nothing is warded off. Heavy armour still makes every hit weaker.

### A flagship without a crew
`crewless_flagship`

- **Off:** The enemy's flagship is the first ship with the highest durability when new, also if it has no crew left from an earlier battle. A flagship without a crew counts as lost, so you win as soon as one ship has had its turn.
- **On:** Ships without a crew are left out, unless none has one.
- **Applies:** with the next battle.

### A duel against the enemy's helper
`duel_helper_free`

- **Off:** A duel is decided when the balance is 0 or 200. Against the enemy's own commodore the code then checks which of the two it is. If you have challenged the commodore who helps him, that check is missing: his ship's crew is set to 0, also when you have lost, and nothing happens to you.
- **On:** The check is there. If you lose, you have lost the battle and the game is over, as against the enemy's own commodore.
- **Also:** If the helper challenges you and wins, you have lost in the original, too. A duel without a winner after 20 exchanges changes nothing for either of you.

### A duel that beats your ally
`duel_beats_all`

- **Off:** After a battle the code goes through all fleets but yours. One is beaten if its flagship is lost, or if the battle has ended with a duel that you have won. For the duel it doesn't check whose fleet it is, so the one that helps your enemy is gone, and also the one that helps you.
- **On:** A won duel only beats the fleet of the commodore who has lost it. The others are beaten if their flagships are lost, as after other battles.

### Surrender to a war fleet
`surrender_share`

- **Off:** Your gold and your cargo are multiplied by 2/3: they take 1/3.
- **On:** They multiply by 1/3.
- **Why:** Their commander says "According to our law, we'll take away 2/3 of your gold and cargo."

### The shots of pirates
`pirate_shot_setup`

- **Off:** With `r` = a fifth of the guns that its type can carry, a ship of the computer has `r + random(r)` shots, one of a merchant or without sails `random(r)`. Merchants are recognised by the last digit of their fleet's number, 1 to 4. That is also true for the pirates 61 to 64.
- **On:** Pirates never count as merchants, so these four are harder to beat.
- **Applies:** with the next battle.

### Where ships flee to
`flee_right_edge`

- **Off:** A ship that can't leave the map in this turn makes for the nearest of 12 hexes at the edge that isn't land. But the game looks for the land at `column x 52 + row` instead of `row x 52 + column`. So a ship can make for a shore, or leave out open sea, and the right edge always counts as sea.
- **On:** It looks at the hex itself. Ships that flee get away more often on a coast.

### A pirate with a Tax Free Permit
`permit_as_marque`

- **Off:** Your nation's Letter of Marque is item `29 + nation`. Pirates are "nation" 6, and item 35 is Portugal's Tax Free Permit. If you carry it without a nation, a battle changes the enemy's friendship as with a letter: less than it should, or up to three times as much.
- **On:** Without a nation you have no letter.

### Taking back a step in a battle
`course_step_back` · *small*

- **Off:** When you plot a course and take back the last step, the mark for its end is written one place too far, behind that step. If you then follow the course, your flagship still sails it.
- **On:** The mark takes the place of the step.

### Targets where a ship was lost
`order_lost_ship` · *small*

- **Off:** Order > Target takes the first ship that has the place under the cursor, also a sunk one or one that has left. Your ship then sails to that place and waits. Info > Other Ships can show the card of a ship that has left.
- **On:** Only ships that are still on the map.

### A boarder without a crew
`boarder_without_crew` · *small*

- **Off:** After boarding, the game only checks whether the ship that was boarded has a crew left. One that boards and loses its own last sailors stays on the map as a ship, and others go on hunting it, though nobody can attack it.
- **On:** Both are checked. It becomes a wreck.

### Two armours at once
`duel_armour_sum` · *small*

- **Off:** In a duel the values of all armours marked as worn are added. You can only wear one, but "worn" belongs to the kind of item: in Joao's story a friend's gift can take the place of the armour that he wears, and if he buys it again, it is worn at once, beside another one. If armour, level (up to 20) and the bonus of the move (up to 10) are more than 100, the damage is negative, counts as very large and becomes the most possible: 50 points and more in place of about 10.
- **On:** Only the best armour counts.

### Colon in the battle orders
`dbcs_colon` · *small*

- **Off:** The text has a Japanese colon, which the English version can't draw: "Turn 1   Attack".
- **On:** "Turn 1 : Attack".

## Nations, pirates and other fleets

### Nations hunt you
`hunt_hero`

- **Off:** At the end of each month a nation (not yours) makes you its enemy if `random(180 - its aggressiveness) < 100 - its friendship with you`. It should then get the order to hunt you. But an `else` is missing, so the order is overwritten at once: its fleets attack those of your nation, merchants or convoys, by which nation is stronger. The same for a nation whose enemy are the pirates: it never hunts the last three of their nine fleets.
- **On:** The order stays. Its war fleets hunt you (they attack only if you have a title), and its merchants go to ports of your nation. Against pirates it hunts all nine.
- **Why:** The Guild's Country Info says about such a nation "Watch out for" it, "They're out to get you."
- **Applies:** at the end of the month, then with each fleet that leaves home.

### Nations take ports from each other
`port_seizure`

- **Off:** Each month the relation of two nations is compared with 4 for "conquest". But a nation in that state always has the bit for the blockade (16) as well, so the number is 20 and never matches. In the same way allies never become friendlier.
- **On:** Only the lower four bits are compared. A nation with a blockade takes a port with a chance of `minimum(10 x its power / the other's, 50)` in 50: the last one in the list that isn't the capital. It gets 80 to 89 % of support there, the old owner keeps at most the rest. At the beginning only Turkey and Italy have a blockade; a story can bring others. That makes about one port in two months.
- **Applies:** at the end of the month.

### Pirates attack merchants
`pirates_merchants`

- **Off:** For pirates who are after merchants, a fleet is a merchant if `n % 10 >= 1 or n % 10 <= 4`, which is always true. They attack any weaker fleet that they meet, war fleets, too.
- **On:** `and` in place of `or`: only the fleets 1 to 4 of each nation.
- **Why:** A waitress who has looked into such a fleet says that it is "attacking merchant fleets indiscriminately".

### Whom the pirates choose
`pirates_target`

- **Off:** The pirates are out to get the nation with the highest `(100 - friendship) x power`, but the product is cut to 16 bits. From a power of 656 on a rich nation can count less than a poor one.
- **On:** The product has 32 bits.
- **Applies:** at the end of the month.

### The leader of the pirates
`rival_growth`

- **Off:** At the end of each month every rival with a lower Navigation Level than yours gets one or two levels more than you have, and one with a lower Battle Level makes up half of the difference and one or two more. The seventh of them should be Antonio Khan, who leads the pirates (person 60). But the levels are compared and raised for person 6, Simon Sekeira, a merchant of Portugal. Khan only gets the better abilities.
- **On:** Khan gets both.
- **Applies:** at the end of the month.

### New ships for each nation
`fleets_by_power`

- **Off:** Each month a nation has `power / 50 + 5` new ships for its merchants and `power / 75 + 5` for its convoys. How good they are goes by `power / 500` (0, 1, or 2 and more). But the power is always that of Portugal, for every nation and for the pirates.
- **On:** It is that of each nation. Rich nations get stronger fleets, poor ones weaker ones.
- **Applies:** at the end of the month.

### Fleets without enough ships
`commander_ships`

- **Off:** A fleet without a commander should get a new one with `random(2) + 4` ships or more. But the loop looks at the first ship ten times, so one ship is enough.
- **On:** It counts the ten places. Little changes in practice, because most fleets get ten new ships at once.
- **Applies:** at the end of the month.

### Battles between nations
`battle_nations`

- **Off:** After a battle between two fleets of the computer the friendship between their nations should get worse. For the attacker's nation the game takes that of the fleet that was in a port last. And if the other fleet is destroyed, its nation is read after its commander has lost it: then no friendship gets worse, but a wrong place in memory.
- **On:** It is that between the attacker's nation and the other one's.

### Friends and enemies after you have changed sides
`defector_helpers`

- **Off:** Which nation your fleet belongs to goes by its number, and so it's always the nation with which you began. After Defect that nation still helps you in battles, its guard fleets go after whoever hunts you, its blockades decide about the guards at a Harbor, and its enemies hunt you.
- **On:** Your present nation counts in all four places.
- **Why:** Your new ruler says "From now on you shall serve our country."

### Ships after Defect
`defect_ships`

- **Off:** Your new ruler forgets three of the four things that he had put aside for you: gold, the type of the ships, and one that is never used. The number of ships stays. You can get them, as type 0: Balsas.
- **On:** The number is 0, too.

### Fleets that leave your part of the sea
`waypoint_corner` · *small*

- **Off:** Only fleets within the 72 x 72 tiles around you really sail. One at the edge of them that wants to go on should get the place where it is as its next goal, but the place within these tiles isn't added. So it turns to their north-west corner, and stays there or comes back, until you have gone. There can be a crowd.
- **On:** It goes on to the next point of its route, like fleets out of your sight.

### Fleets near your port
`fleets_in_streets` · *small*

- **Off:** While you are in a port, the map of the town is in memory where that of the sea was. The fleets near by still look for their way there. When you leave, some of them are on land, and can't move.
- **On:** They go on from one point of their route to the next, like fleets out of your sight.

### Fleets that find no way
`fleet_no_way_heading` · *small*

- **Off:** If a fleet near you finds no way to its goal, the direction of its next step is 255, for "none". The game only knows 8 as "no step", so it reads behind the table of directions: 2 tiles to the south, twice as fast as usual.
- **On:** Without this step.

## People and stories

### Stories that take your items
`story_gifts`

- **Off:** Nine gifts of the stories are written to a fixed place in your list of items, whatever is there: Joao's Aqua Tiara and Rapier, Catalina's Saber, Otto's three gifts from the king, Pietro's Sextant and Telescope, Ali's Cat. And if Joao has 20 items, Poseidon's Staff replaces the last one, even an armour that he wears.
- **On:** A gift goes to a free place. Without one it is left out, and so is a weapon or an armour that you already have. Pietro waits in Massawa with the staff until Joao has a free place. Only if none of his items can be sold or used up, he gives away what he needs least.
- **Why:** The Item Shop says "You already have the maximum of 20 items. You'll have to sell one first." So a full list means that you choose what goes, not that something of yours disappears.

### The debtor before the Bank has named him
`debtor_named_first`

- **Off:** With the original's job Collect Debt, the variable for the debtor still has the number of a port until you have been in the Bank of Venice, and the amount is that of your last job. The person with that number pays you 50,000 gold for each unit, up to 7,000,000, and you keep it.
- **On:** Nobody is the debtor until the Bank has told you who it is.
- **Also:** With "Better Guild jobs" it is always so.

### Stories remember what has happened
`snr_e9_flag_clear`

- **Off:** Your answer to a question of a story is kept in one bit. For NO the byte is combined with `0xFE << n` instead of with all bits but `1 << n`, which also clears the bits below it: up to seven other things that the story remembers. That matters in one place: if Joao refuses to make Enrico his Bookkeeper, he can get the church's 1,000 gold again, and a second rapier in place of one of his items.
- **On:** Only the bit of the answer is cleared.

### Hidden ports stay unnamed
`hidden_ports_unmentioned`

- **Off:** Joao's and Ernst's stories hide Sakai and Nagasaki (Ernst's also Changan) until the story leads there. The lookouts check that, but not the guests in the Pub, the Guild, the waitress and the Bank, who send you there, nor the nations, who send their merchants there.
- **On:** All of them check it. A job goes to the next port in the list instead, another debtor is drawn, and no merchant fleet sails there.
- **Why:** They tell you about a port that you can't find there yet, so you sail for nothing. What the story hides from you, nobody should know.

### The collectors' rumours
`rumor_villages`

- **Off:** A collector's Rumor is about the first discovery from 0 to 49 that nobody has seen. But the 50 discoveries of a game are drawn from 0 to 97, so about half of them never come up, and then he has "nothing new".
- **On:** It is about the first one from 0 to 97.

### A rumour for a month
`rumor_fake_kept`

- **Off:** Each time that you ask, the position is wrong if `random(80) > Luck`, and a wrong one is drawn anew. So asking again and again shows the right one: the one that comes back.
- **On:** For the same discovery he gives the same position until the next month, right or wrong, or until you have seen it.
- **Why:** This closes a clear loophole: asking costs nothing, so you could always find out the right position.

### Generous rounds in poor ports
`treat_rumor_wrap`

- **Off:** With `u = 200 x bottles / Economy` a guest tells you about a port near by if `random(1300 - 12 x u) > Economy`, else where goods sell well. So more bottles mean goods. But from `u` = 109 on the range is negative and counts as some 65,000: then it is nearly always about a port. The most are 50 bottles, so that happens with an Economy below 92.
- **On:** A negative range counts as 0: then it is always about goods, if you have any on board.

### Wrong positions in rumours
`false_rumor_south`

- **Off:** The latitude of a wrong position is `5 x |n - 10|` degrees with `n = random(27)`. It should be north from `n >= 10` on, but the check is `n >= 50`, which is never true. So it is always in the south, up to 80 degrees, and you can often tell that it is wrong.
- **On:** `n >= 10`: anywhere between 50 degrees south and 80 degrees north. 10 of 27 are in the south.

### The Guild's jobs in January
`january_jobs`

- **Off:** The random numbers of jobs and missions begin with `(sea experience + Navigation Level) x month x year + day`. The months count from 0, so in January the product is 0, and on the same day of January you get the same jobs in every year.
- **On:** January counts as month 12. The other months stay as they are.

### The Guild's jobs while the ruler waits
`jobs_while_ruler_waits`

- **Off:** When you enter a Guild and your greatest fame is enough for the next title, the script draws your ruler's mission and then jumps over the part that draws the three jobs. So every Guild keeps the same three, and you can still take them. Once a Harbor of your nation or a guest in a Pub has told you that your ruler is looking for you, the Guild has no jobs at all until you have seen him.
- **On:** It jumps to that part. When you have been told, there are still no jobs.
- **Why:** The jobs change from day to day, and as long as nobody has told you about your ruler, you can't know why they suddenly don't.
- **Also:** With "Better Guild jobs" it is always so.

### The ruler's wish for discoveries
`discovery_mission_left`

- **Off:** Your ruler can ask for discoveries worth `50 x (minimum(title, 6) / 3 + 1)` points: 50, 100 or 150. The only check is whether exactly all 50 of the game are reported. With fewer left than he wants you can only give up. And once all are reported, he has a letter or a treaty for you, even if there are still treasures.
- **On:** He asks for them only if those that nobody has reported are worth enough. If not, he wants a treasure, and only if none is left, a treaty, or for the first title a letter. If a mission is running and you bring him the last discovery, he is content.
- **Why:** If a discovery isn't enough for him, he says "But the world is still full of marvelous things. Go and find me something else." Then there must be something left to find.
- **Also:** You can be sent for a treasure before you have the second title.

### The ruler's wish for a treasure
`treasure_search_ends`

- **Off:** The search for the next treasure looks for one whose map you haven't bought, and has no end if there is none. The mission is only left out if you have **brought** all seven. So if you have bought a map but never brought the treasure, the game can hang. And with all seven brought, there is a letter or a treaty, even if there is still a lot to discover.
- **On:** If no treasure is left, he wants discoveries, if enough are left. If not, a treaty, or for the first title a letter.

### A job that locks you in a port
`own_story_first` · *small*

- **Off:** In each building the script of the jobs runs first, and your own story only if that had nothing to say. In five places (Ali twice, Otto twice, Catalina once) the Harbor doesn't let you leave before a scene of your story in a building where jobs talk, too. With such a job the scene never comes until you give it up.
- **On:** Your own story runs first. If it has gone on, the job waits for your next visit.
- **Why:** You must never get stuck. Which of the two comes first makes no difference to the game otherwise.

### The Duchess and Pietro's money
`duchess_gold` · *small*

- **Off:** When the Duchess hires Pietro, his gold is **set** to 5,000, even if he has more, and his account to 0, savings or debt. Mercator does the same with Ernst's gold at the very beginning.
- **On:** `maximum(gold, 5000)`. A debt is paid off, savings stay.
- **Why:** She says "Here is the money I promised. And I will take care of your debts.", and Mercator "here's the money I promised you." Neither can leave you with less than you had.

### The last battle of Catalina's story
`catalina_ending_pirates` · *small*

- **Off:** In the last part of her story a flag says that she has met Martinez's ships, also if she has fled from them. It is never cleared, and with it the story ends after the next battle in which any enemy loses his fleet, even a merchant.
- **On:** The flag is cleared before each battle against somebody who isn't a pirate.

### Ali without a title in Istanbul
`story_opens_palace` · *small*

- **Off:** The Sultan sends for Ali, and until he has been there, no other building of Istanbul lets him in, nor the Harbor out. But the guard of the Palace only checks for a title or a mission of his own ruler, not for the story. Without either Ali can't leave the city any more.
- **On:** The guard lets him in while the Sultan waits for him.
- **Why:** You must never get stuck.

### Secret items in the Item Shop
`item_shop_night_greeting` · *small*

- **Off:** The shop sells its secret item from 2:00 to 3:00 at night, but the check for the greeting that tells of it is 4:00 to 6:00, when it is closed.
- **On:** Both are 2:00 to 3:00.

### Where Cinnamon and Ivory are sold
`waitress_far_goods` · *small*

- **Off:** For the goods of a job a waitress looks at the specialties of the ports 0 to 39 and at what is sold everywhere in a region. Cinnamon, Nutmeg, Tobacco and Ivory are only specialties of ports from 40 on, so she never knows.
- **On:** She looks at her own port first, then as before. If that finds nothing, she names a port from 40 on in her own region, or else only the region of such a port: in Europe she says "India" for Cinnamon, and in Goa "Ceylon".
- **Why:** 14 waitresses work in those ports themselves. The ones in Malacca (Cinnamon), Banda (Nutmeg), Havana (Tobacco), San Jorge and Sofala (Ivory) say "Sorry, I don't know" about goods that their own Market sells.

### The map of a treasure that you have found
`treasure_map_once` · *small*

- **Off:** The guest in the Pub sells you the map for your ruler's treasure if you don't have it. After you have dug up the treasure the map is gone, so he sells it again for 1,000 gold.
- **On:** He also checks whether you have the treasure.

### Jobs about people who are gone
`job_person_exists` · *small*

- **Off:** The Bank's debtor, and the person with the map for your ruler's treasure, are drawn by the port in which they look for work. A captain who is gone because you have beaten him has such a port, too. Then you can't do the job.
- **On:** Only people who still exist are drawn.
- **Also:** With "Better Guild jobs" and "Better missions from your ruler" it is always so.

### Job Info from a waitress
`waitress_job_texts` · *small*

- **Off:** Two texts are put together wrongly: for a letter the name of the port is missing ("If you are looking for , I believe it's around"), for a transport a space ("in the area ofIberia").
- **On:** Both are there.

### A Duke's fortune
`fortune_duke_rank` · *small*

- **Off:** Career tells a Duke how much fame the next title takes, up to 63,332. There is no next title: the number is what comes behind the table.
- **On:** Only about his levels.

### Negative amounts of gold in stories
`snr_e7_negative_gold` · *small*

- **Off:** When a story takes gold, the amount is compared with what you have without a sign. A negative amount would take all of it. No story of the game has one.
- **On:** You would get that amount.

### The pages of the book at the end
`book_page_wait` · *small*

- **Off:** In the book at the end of a story each page stays for `3 x (336 - its letters)` steps of 17.2 ms. But that is cut to a byte, so it's 0 to 4.4 seconds, as if by chance.
- **On:** It isn't cut: 2 to 11.4 seconds, longer the less text there is. The whole book takes 13 to 40 seconds longer.

## Time, items and texts

### Leap years
`leap_year`

- **Off:** The test looks at the year before, and a year must be divisible by 100 and not by 400. So February always has 28 days from 1522 to 1553.
- **On:** It has 29 days in 1524, 1528 and so on to 1552, so every date after that comes a day later than in the original.

### The last item is used only once
`last_item_again`

- **Off:** After you have used up your last item, the list of your items comes back empty. Enter there chooses the first entry, which is still the old item in memory, and it works again, as often as you like.
- **On:** Without items the list doesn't come back.

### One cross on a treasure map
`treasure_map_crosses`

- **Off:** The cross is drawn for each village in the part of the world that the map shows, not only for the right one. 6 of the 98 maps show two.
- **On:** Only for the right one.

### Music in the title menu
`title_music_again`

- **Off:** The title menu starts its music before it loads the settings of a new game. So the setting BGM of the game that has just ended counts, and if that was off, the menu is silent.
- **On:** The settings are loaded first.
- **Why:** The title menu should be the same each time, whatever game you have played before.

### The beep at the start
`launcher_beep`

- **Off:** The original's launcher beeps through the PC speaker (a BEL character) when the game starts. The page plays that as a short tone.
- **On:** It is silent.
- **Why:** It is out of place: a bare beep before the logo and the music, and it tells you nothing.

### A sextant, but no mates
`instrument_without_mates` · *small*

- **Off:** Without Celestial Navigation you have to choose a mate who uses the instrument. Without any mates the list is empty, but Enter still takes its first entry, whoever was first in the last list. If that one knows Celestial Navigation, the position is even right.
- **On:** No list: you try it yourself at once.

### Any key is enough
`any_key_lost` · *small*

- **Off:** Where the game waits for any key without the blinking arrow (six places, e.g. KOEI's logo), it looks for a key, then empties the keyboard's buffer, then looks again. About every second key press is lost.
- **On:** The first one counts.

### Putting something on
`equip_extra_key` · *small*

- **Off:** After YES to "Will you put it on?" the question stays until you press another key. After NO it doesn't.
- **On:** It goes away at once.
- **Why:** Both answers should work in the same way. A key that you don't expect to need is a surprise.

### Pocket Watch
`pocket_watch_time` · *small*

- **Off:** The minutes are `step % 3 x 30` in place of `x 20`: 0, 30 or 60. PM begins at step 24 (8:00) in place of 36 (12:00). At 10:40 in the morning it says "10:60 PM".
- **On:** `x 20`, and PM from noon on.

### The last day of the game
`retirement_date_text` · *small*

- **Off:** The last day is the end of 1553, but the text is written when the year has already changed: December 31st, 1554.
- **On:** It says 1553.

### Missing first letters
`text_first_letter` · *small*

- **Off:** When a text is written behind another one and its first word goes to the next line, the first two letters land in the same place: "he area of".
- **On:** The first letter moves on, too: "the area of".

### Negative and very large numbers
`printf_sign_padding` · *small*

- **Off:** A negative number filled up with zeros looks like "000-5", and numbers from 2,147,483,648 on are a single wrong character. As far as we know no text of the game shows such a number.
- **On:** They are written correctly.

### Colours in the Pub
`pub_palette` · *small*

- **Off:** The card of a ship's crew in Recruit Crew loads the 16 colours of Ship Info for the whole screen, and nobody puts back those of the Pub until you leave.
- **On:** The Pub's colours come back when the sailors are placed.
