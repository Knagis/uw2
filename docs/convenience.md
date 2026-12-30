# Conveniences

What each option under **Conveniences** in the settings (F9) changes. They don't change the rules of the game: no prices, no chances. The one exception is "Losing half your fame".

- **Off** is what the original does.
- **On** is what the option does.
- **Why** is the reason for it, where it isn't plain.
- **Applies** says from when on it counts, if that isn't at once.

The word under each title is the option's name in the code (`src/game/main_exe/options.ts`).

## Saved games

### Save automatically
`auto_save`

- **Off:** The game is only saved when you do it.
- **On:** It is also saved when you set sail, at most once in 5 minutes of real time, in slots 9 and 10 by turns. An empty slot of the two comes first. The menu Save shows them in grey. They are ordinary saved games: you start in the street before the Harbor, and the DOS game can load them, too.
- **Applies:** with the next departure.

## Number pad

### Enter, Backspace and Del on the number pad
`number_pad_enter`

- **Off:** Enter takes the number typed last, or what was calculated up to the last + or -: `5 + 3 Enter` gives 5, `5 * 3 Enter` gives 3. Only `=` calculates. Backspace and Del do nothing, Down clears everything.
- **On:** Enter finishes the calculation first: 8 and 15. Backspace deletes the last digit, also of a result or of the maximum. Del clears everything, like the button AC.

### The number pad begins with what there is
`pad_present_amount`

- **Off:** The pad begins empty where you set a new amount of something. Enter at once means 0, or the least that is allowed.
- **On:** It begins with the present amount, and Enter keeps it:
  - sailors of a ship: Recruit Crew and Dismiss Crew in the Pub, Crew > Transfer Crew
  - goods of a ship when you move them between ships
  - bunks and places for guns: Remodel > Load Capacity, and a new ship (those of its model)
  - the wages of a mate who asks for more

  Dismiss Crew asks nothing if the number stays the same.

### A named price on the number pad
`pad_bookkeeper_offer`

- **Off:** When you haggle for a ship, your Bookkeeper says how low the Shipyard will go (exactly with Accounting, else 5 % too low to 4 % too high). Then the pad begins empty.
- **On:** It begins with that number, or with all the gold that you have if that is less. If the Bookkeeper has just become the captain of the first ship, the pad keeps that number for a second ship of the same price, until you leave the Shipyard. In the Market it begins with the price that the merchant has named after an offer that was too low; he accepts that price.

### The last bet on the number pad
`pad_last_bet`

- **Off:** At Dice and Black Jack the pad for your bet (10 to 500) begins empty in every round.
- **On:** From the second round on it begins with your last bet (at Dice the one that was agreed), or with the most that you can still bet. It is forgotten when you leave the table.

## Menus and lists

### Menus remember your choice
`menus_remember`

- **Off:** Every menu and list begins at its first item each time that it is shown, also when you come back to it with Esc.
- **On:** The cursor is on the item that you chose there last, and a list is scrolled as it was. If that item is grey now, it is the next one. All this is forgotten when you are back in the street, at sea, or at the menu of a turn in a battle.
  - Save and Load share one place, the slot chosen last. It isn't forgotten in the street, and it also counts for Load in the title menu.
  - Not for YES / NO, the number pad, and choosing a hex in a battle.

### Your items by name
`items_sorted`

- **Off:** Your items are listed in the order in which you got them.
- **On:** In alphabetical order: Info > Items, selling in the Item Shop, presents for a waitress, treasure maps at a cartographer's. The goods of a shop stay as they are, and so does the order in the saved game.

## Trade and jobs

### Market Rate on one page
`market_rate_one_page`

- **Off:** A table has room for five goods. Spices, Others (six each) and Food (seven) need a second page.
- **On:** The table is as long as it has to be.

### Better advice where to sell
`bookkeeper_two_ports`

- **Off:** Fleet > Log of Goods names the port with the highest price of all that you have visited, even if it is on the other side of the world and pays only a little more.
- **On:** It names the two best ports. They are compared by what you would get there for all of these goods on your ships, less for the distance by sea: 40 days away, the earnings count half.
- **Also:** With "Markets run out of gold" only what a Market can still pay this month counts, and you are told if the best one can't pay for everything. With that option the advice is always like this, even if this one is off.

### Where to buy the goods for a job
`job_goods_hint`

- **Off:** The head trader or your ruler only names the goods. A waitress may know more.
- **On:** While you still need goods for such a job, any Market says after the greeting that it sells them, or names the nearest port that does. Only ports that you have visited count, and only if they are at most a week away. If there is none, it names only the part of the world. Finding a new port that sells them is up to you.
- **Applies:** with the next visit to a Market.

### Jobs in the journal
`journal_jobs`

- **Off:** Info > Journal has texts for the jobs of the Guild and the missions of your ruler, but the game never writes them.
- **On:** Each job is written down when you take it, with goods, amount, port and time limit, and also how it ended. The entry of a job that you still have never drops out when the journal is full.
- **Applies:** with the next job.

### Losing half your fame
`halved_fame`

- **Off:** At 30 places the stories divide all three kinds of your fame by 2 without a warning: if you refuse or give up one of your ruler's missions, and if Ernst or Pietro has signed a contract with somebody else than his patron.
- **On:** Adventure fame is never taken. Trade and piracy fame are still halved, but if one of them is 1,000 or more, your First Mate first tells you what would be left and asks YES or NO. After NO the ruler asks again, the mission goes on, or the contract isn't signed.
- **Why:** Losing adventure fame can lock you out of the rest of your story. A whole game has only about 48,600 points of it, and the last chapters of Joao, Ernst and Pietro need 40,000. Once you have more than about 17,000, losing half of it a single time can make that impossible. Trade and piracy fame can always be earned again.
- **Also:** With "Better missions from your ruler" (Balance) it is always so for his missions.

## Ships and mates

### No worse figurehead by mistake
`figurehead_question`

- **Off:** Remodel > Figurehead replaces the one that the ship has without a word, also by a worse one.
- **On:** If the ship already has the same one or a better one, the Shipyard asks first. Better means a higher rank, from the Sea Horse (1) to the Goddess (10).

### New captains without a job
`captains_without_jobs`

- **Off:** The first mate in the list who isn't a captain yet gets a new ship, even if he is your First Mate, Bookkeeper or Chief Navigator. That job is empty afterwards.
- **On:** The first mate without any job gets it. Only if there is none, it is as in the original. This counts for ships from the Shipyard, from a dock, captured in a battle, and given by a story.
- **Applies:** with the next ship.

### More than 12 lookouts in red
`lookouts_shown_red`

- **Off:** Nothing tells you how many lookouts are useful. Your fleet sees as far as the ship with the most lookouts has, at most 12 tiles (twice that with a Telescope; a ship is 2 x 2 tiles large). More of them see no farther.
- **On:** A number of lookouts above 12 is red: in Assign Crew, the table of the fleet, Ship Info, the crew's card in the Pub, and Harbor > Sail.

## Sailing and maps

### Auto Sail by name
`auto_sail_by_name`

- **Off:** Auto Sail lists the ports region by region, beginning with Lisbon, Seville and Istanbul.
- **On:** In alphabetical order. A letter jumps to the first port that begins with it, the same letter again to the next one.

### Villages as destinations
`village_destination`

- **Off:** Key 5 at sea takes only ports as a destination. Towards a village the fleet sails as far as it can, and you have to go ashore yourself.
- **On:** A village that you have seen is like a port: the fleet sails to the water beside it, and there your mate asks whether to land. With NO you can choose another destination.
- **Applies:** with the next destination.

### Names of ports on the Chart
`chart_port_names`

- **Off:** The closer view of Info > Chart shows ports without names.
- **On:** It names each port that you know, where there is room for the name. Not on treasure maps, and not on the overview of the world.

### Scrolling maps
`map_scroll`

- **Off:** The Port Map and the closer view of the Chart show one place, and any key closes them.
- **On:** The arrow keys and 8 4 6 2 move them, the Port Map by a quarter of the screen, the Chart by half. A click near a side does the same. Any other key, or a click in the middle, closes the map. What you don't know stays covered.

### The position under the wheel
`wheel_position`

- **Off:** A Quadrant, Sextant or Theodolite can't be equipped. Item > Use tells your position once.
- **On:** If you know Celestial Navigation yourself (a mate doesn't count), you can equip one of them. Then your latitude and longitude are always shown under the wheel at sea, in steps of 5 degrees (Quadrant), 2 (Sextant) or 1 (Theodolite). A new reading comes only when the fleet is farther from the place of the last one than that step.
- **Also:** While you wear it, the Item Shop doesn't buy it. The DOS game doesn't know that it is equipped; after playing there you have to equip it again.

## Discoveries

### Search shows a discovery again
`search_shows_found`

- **Off:** In a village whose discovery you have found, Search only says "There is nothing interesting to find here."
- **On:** It shows the card of the discovery again. Nothing is found, earned or fought a second time.

### How much of the world is charted
`charted_share`

- **Off:** A cartographer pays for what is new and says nothing about the whole.
- **On:** At each report he also tells you the percentage. 100 % are the 3,300 areas that complete the world map, out of 4,050 in all.

## Battles and duels

### Quick battles
`quick_battles`

- **Off:** Each ship of the computer takes its time. With ten ships on each side it can take a minute until it's your turn again.
- **On:** They move at 4 times the speed, or at your own if that is higher, but at your own speed while your flagship is shot at or boarded. Results and random numbers are the same.

### Ships without fighters escape
`escape_without_fighters`

- **Off:** All your ships begin a battle with the order Attack, also those with nobody for combat, which can neither board nor defend themselves.
- **On:** Those begin with Escape. Not your flagship, and not the ships of somebody who helps you. You can change it with Order as always.
- **Applies:** with the next battle.

### The panel shows the ship that gets orders
`panel_shows_ship`

- **Off:** The panel beside the map of a battle always shows your flagship.
- **On:** While you give orders it shows the ship under the cursor, and while you choose a target the enemy ship there, without its shots (Info > Other Ships doesn't tell them either). Afterwards it is your flagship again.

### The enemy's numbers in colour
`enemy_number_colors`

- **Off:** The numbers on the ships are white for both flagships and blue for all others, on both sides.
- **On:** The enemy's are red, and yellow on the flagship. Yours stay as they are.
