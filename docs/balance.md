# Balance

What each option under **Balance** in the settings (F9) changes. These options change the rules of the game on purpose. The goal isn't to make the game harder, but to improve the feeling of progression and to make more of the game's features useful.

- **Off** is what the original does.
- **On** is what the option does.
- **Also** is anything else that you may notice.

The word under each title is the option's name in the code (`src/game/main_exe/options.ts`). Most of the numbers are in `src/game/shared/rules.ts`.

Four things that hold for all of them:

- **Days** of a job or a mission are days at sea to that place, reckoned with 30 tiles a day along the shortest way around the coasts.
- **Tiles:** On the map at sea a ship, a port and a village are each 2 x 2 tiles large. You see 24 x 24 tiles at a time, and the whole world has 2,160 x 1,080.
- **Options can be switched on or off in the middle of a game.** A job, a mission or a ship order that you already have goes on by the rules under which you got it.
- **Saved games** keep what the original doesn't know behind its own data. The DOS game can load them and ignores that part. After you have saved in the DOS game, that part is forgotten for this slot.

Contents: [World map](#the-world-map-requires-skills) · [Mates](#more-distinct-chief-mates) · [Fleeing](#a-head-start-when-you-flee) · [Auto Sail](#better-auto-sail) · [Livelier seas](#livelier-seas) · [Markets](#markets-run-out-of-gold) · [Guild jobs](#better-guild-jobs) · [Missions](#better-missions-from-your-ruler) · [Ruler's ships](#better-ships-from-your-ruler) · [Debt](#too-much-debt) · [Bigger ships](#bigger-ships-must-be-earned) · [Winning ports](#winning-ports-for-your-nation)

## The world map requires skills
`charting_needs_cartography`

- **Off:** The world map is drawn wherever you sail, and it always marks your fleet. Cartography is only needed for a contract with a cartographer, who pays for what you have charted since that contract.
- **On:**
  - The map is drawn only while you or your Chief Navigator knows Cartography. Other mates don't count. Areas that you cross without the skill stay grey, with their towns and villages. You have to come back with the skill to chart them.
  - A new contract with a cartographer keeps what you have charted before it, so Report pays for that, too.
  - At sea the map marks your fleet only if you carry a Quadrant, Sextant or Theodolite (it needn't be equipped), and you or your Chief Navigator knows Celestial Navigation. In a port the mark is always there.
- **Also:** Item > Use still works with any mate who knows Celestial Navigation. What was charted before you switched the option on stays.

## More distinct chief mates
`mate_jobs`

- **Off:** The First Mate is responsible for Auto Sail and learns navigation twice as fast as other mates. He and the Chief Navigator both help in battles and with the weather. The Chief Navigator's Navigation Level counts for nothing. Only captains learn from a battle. Negotiation helps only in the Market, and only your own.
- **On:** Each of the three has jobs of his own.

| Mate | What he is good for |
|---|---|
| Chief Navigator | Auto Sail needs his Celestial Navigation; yours doesn't count. Only he warns of bad weather, and the better Luck of you two keeps it away. He learns navigation twice as fast. |
| | On your own ship the higher Navigation Level of you two counts, but at most 5 levels more than yours: for its speed, for damage in storms, and when you flee from attackers. |
| First Mate | In battles on your own ship the better of you two counts for Leadership, Swordplay and Battle Level, and one of you with Gunnery is enough. He gets the battle experience that you get there. |
| | Against rats (after 30 days at sea) the better Luck and the higher Navigation Level of you two count, against scurvy (after 60 days) the better Luck. On your own ship the better Knowledge of you two decides how many sailors die of scurvy. |
| Bookkeeper | Negotiation, his or yours, lowers the lowest price for a ship by another 5 % of its price. In the Market his Negotiation is as good as yours. |

- **Also:** Without a Chief Navigator there is no Auto Sail, and nobody warns you of bad weather.

## A head start when you flee
`flee_head_start`

- **Off:** A fleet from which you have fled turns away in one case of three. Else it attacks again in the next step of the time (20 minutes), if it is still day. Some fleets, e.g. those of a story, always do.
- **On:** For a day after you flee or surrender nobody attacks you, and the fleet from which you got away stays where it is. After that day it looks for you again.
- **Also:** Fleets of a story attack a day later, too.

## Better Auto Sail
`navigator_routes`

- **Off:** Everybody sails the same way, along a net of points that mostly follow the coasts, and only where you have been before. Nothing leads across the Atlantic: Lisbon to Havana goes by Greenland and takes three times as long as it has to. Wind and currents don't count.
- **On:** The route goes by the points of your Chief Navigator, or of your First Mate while "More distinct chief mates" is off:

  `points = (Seamanship + Knowledge) / 2 + minimum(Navigation Level, 10)`

| Level | Points | Longest way between two ports | Misjudges distances by up to | Uses winds and currents | Names too few days by up to |
|---|---|---|---|---|---|
| 1 | below 65 | 120 tiles | 60 % | no | 40 % |
| 2 | 65 | 160 tiles, or along any coast | 40 % | no | 30 % |
| 3 | 80 | 210 tiles, or along any coast | 25 % | no | 20 % |
| 4 | 95 | 240 tiles, or along any coast | 10 % | yes | 10 % |
| 5 | 97 | no limit | 0 | yes | 0 |

- The ports are only landmarks: you have to know them, but the fleet doesn't call there.
- What a navigator misjudges is fixed for him and each pair of ports. Loading the game again doesn't change it.
- Of all routes that he can find he takes the one that he thinks is the quickest. If the original's way is quicker, he takes that, so nobody is slower than in the original.
- He only sails through parts of the sea that your world map shows. If there is no such way, he says so.
- When you have chosen the port, he tells you how many days he expects. If your food or water doesn't last that long, your First Mate says so, and you can stay where you are. He believes the navigator's number.

## Livelier seas
`livelier_seas`

- **Off:** About 18 of the 63 fleets of the computer are at sea. Out of your sight a fleet jumps to the next point of its route once a day, 27 tiles on average, whatever its ships and the wind are. Battles happen only by day, but most fleets have their turn at night: so pirates and the fleets of Portugal and half of Spain never fight out of your sight. A pursuer whom you outrun is soon beside you again.
- **On:** About 50 fleets are at sea. They really sail, in your sight and out of it, as fast as their ships, their captain and the usual wind allow. Each captain plans his route by the rules of "Better Auto Sail" (always, even if that option is off), but he knows all ports and the whole sea. Merchant captains have 20 points more.

**Merchants**

- All of a nation sail at the same time, not only two of them, and each has a destination of his own. They stay in a port for 3 to 5 days, not 8 to 15.
- Where they trade goes by their ships. With an average trade tier of 2 or more (see [the tiers](#bigger-ships-must-be-earned)) they cross the ocean, else they stay in Europe. Three fleets each of Spain, England and Holland always sail to the Caribbean, and three of Portugal to India. They call at three ports there before they sail home.
- Two war fleets of each nation escort merchants. They sail side by side, at the lower speed of the two, and whoever attacks the merchant has to fight the escort, too. A merchant with an escort is rich: 50,000 to 100,000 gold, by the power of his nation, and precious goods worth 50,000 to 100,000 gold on his way home. A merchant without one has some 3,000 to 9,000 gold.

**War fleets**

- Of the five war fleets of each nation two escort merchants, one patrols in front of its ports, and the others hunt whom the nation is after.
- A patrol goes after somebody who hunts a merchant of its nation, if he is at most 80 tiles away.
- Any war fleet (they make about 15 tiles a day) that sees a pirate at most 4 tiles away goes after him for a day. Then it lets him go, and leaves him alone for a week. Most of these chases fail.

**Pirates**

- Home ports: Tunis (three pirates), Algiers (two), Havana, Caracas, Cartagena and Margarita. A pirate who has lost his fleet begins again at his home port.
- Each cruises in the waters within 80 tiles around his port and goes after a merchant whom he finds within 30 tiles, unless a stronger escort is with him. He gives up when the prey leaves these waters, and one day in eight anyway. Then he leaves this fleet alone for a week.
- **You are prey only if you have a title.** One of the two pirates of Algiers at a time may then also follow you anywhere, and gives up one day in 15.
- Pirates want big prey. What counts is by how much the average war tier of his ships is higher than that of yours. Each time that he finds you:

| His ships | He hunts you |
|---|---|
| not better | always |
| less than 1 tier better | 50 % |
| 1 to 2 tiers better | 25 % |
| 2 tiers better or more | 10 % |

- If he doesn't, he leaves you alone for a week.
- A pirate who sees stronger war fleets near him flees and has lost whom he hunted. So you can lead a pirate to a war fleet.
- After a robbery or a defeat he stays in his port for 60 days. A merchant who was robbed loses a fifth of his gold and goods.
- The two strongest of Tunis take turns to raid a distant part of the world: Africa, the Middle East, India, Southeast Asia or the Far East. There he hunts within 160 tiles of a port for up to 30 days, and hears of prey 80 tiles away. After one fight he sails home, and it is the other one's turn. If he found nobody, he attacks the first fleet that he meets on the way home, also a war fleet, or you with a title.

**Better ships**

- After 4 trades of a merchant, 2 won battles of a war fleet or 3 of a pirate, one of its ships gets one tier better, up to tier 4.

**What stays about the same:** the ports grow and the prices change about as fast as in the original, because only every second merchant counts for a port. Only one in six battles between two nations costs friendship, and none with pirates. Fleets of a story, and somebody whom the Guild or your ruler wants beaten, behave as in the original.

## Markets run out of gold
`market_purse`

- **Off:** A Market buys whatever you bring.
- **On:** Each month a Market has 400 gold for each point of its Economy, and at most half of that for one category of goods. With an Economy of 500 that is 200,000 gold in all, and 100,000 for each category.
  - Market Rate says how much it still has for the category.
  - In Sell Goods the number pad ends at what the Market can pay.
  - At the beginning of a month everything is there again.
- **Also:** Only what you sell counts, also what you have sold this month while the option was off. The Bookkeeper's advice where to sell takes it into account.

## Better Guild jobs
`guild_jobs`

- **Off:** The jobs hardly depend on you, and Guilds outside Europe have only letters.
  - Buy Goods brings 21,000, 25,000 or 40,000 gold by your title, for goods that are often sold next door.
  - Transport Goods brings 1,000, 10,000 or 30,000 gold by your title for 50 to 140 units. You have to fetch both the goods and the payment in another port.
  - Deliver Letter brings 700 gold and 50 trade fame, but only after you have gone back.
  - Collect Debt is always for the bank of Venice: 5,000 gold for 5 ingots, from Knight on 20,000 for 10, wherever the debtor is.
  - Defeat Pirates wants one to three fleets of any pirates by your title, for 10,000 to 30,000 gold and 300 to 1,500 piracy fame.
- **On:** The jobs have five levels. You get goods to buy or to transport in the port where you take the job, and only Buy Goods has to be brought back there. All others are paid where they end.

### The level of a job

| Level | Trade fame | or title | Economy of the port | Days one way |
|---|---|---|---|---|
| 1 | 0 | none | 0 | up to 8 |
| 2 | 500 | Page | 200 | up to 15 |
| 3 | 4,500 | Knight | 400 | up to 24 |
| 4 | 12,500 | Baron | 600 | up to 35 |
| 5 | 24,500 | Earl | 800 | more than 35 |

- You need the trade fame **or** the title. The port must have the Economy as well, but a capital has all levels.
- One job in ten is a level higher, if the port allows it. One in ten is of any lower level.
- For Defeat Pirates your **piracy fame** counts, with the same limits, and no title.
- The three jobs of a list are of different kinds. A new job is never about the same goods, port or person as the last one that you took, and if possible not as the two before it.

**Example:** You have 5,000 trade fame and the title Page. The title alone would mean level 2, the fame makes it 3.

- In Lisbon, a capital, most jobs are of level 3, one in ten is of level 4, and one in ten of level 1 or 2.
- In Valencia, with an Economy of 320, they are of level 2, and one in ten of level 1.
- In Algiers, with 160, all are of level 1.

### What the jobs pay

Gold. Days are those of the way there, months those of the way there and back:

| Level | Buy Goods, for each unit and month | Transport Goods, for each unit and day | Letter, for each day | Debt, for each day | Pirate |
|---|---|---|---|---|---|
| 1 | 70 | 3 | 250 | 1,000 | 10,000 |
| 2 | 140 | 5 | 750 | 2,000 | 30,000 |
| 3 | 140 | 5 | 1,250 | 3,000 | 80,000 |
| 4 | 140 | 5 | 3,000 | 6,000 | 150,000 |
| 5 | 140 | 5 | 4,000 | 8,000 | 250,000 |

Fame. It is trade fame, for a pirate piracy fame, and for a debt so much of both:

| Level | Buy Goods | Transport Goods | Letter | Debt | Pirate |
|---|---|---|---|---|---|
| 1 | 200 | 100 | 50 | 100 | 100 |
| 2 | 400 | 200 | 100 | 200 | 200 |
| 3 | 700 | 350 | 200 | 350 | 400 |
| 4 | 1,200 | 600 | 300 | 600 | 700 |
| 5 | 2,000 | 1,000 | 500 | 1,000 | 1,200 |

**How many goods** (Buy Goods and Transport Goods): 30 to 70 % of what your whole fleet can carry. One job in five wants more, up to what you could carry with one more ship. At least 30 units, at most 300, 1,000, 1,500, 2,500 or 3,000 by the level, and not more than about 300,000 gold's worth.

**Fame for goods:** From level 2 on the full fame takes 200, 250, 350 or 500 units (levels 2 to 5). Fewer bring less in proportion, but never less than level 1 does.

All **examples** below are for the Guild of Lisbon at the beginning of the game, unless they name another one. The goods in them fill half of what your fleet can carry.

### Buy Goods

- The head trader of this port wants goods that this port doesn't sell. The nearest port that does is as far away as the level says. Goods that cost 100 gold or more are at least level 2, goods from overseas mostly at least level 3.
- Payment: the usual price here, plus the gold of the table, which is at least 10,000 in all.
- The specialty of a port, such as Musk in Malindi, is sold out there after about four purchases. Of such goods he wants at most what three of your ships can carry. The gold for the voyage and the fame are still those for the full number.
- A tenth of the payment is an advance: at least 10,000 gold, but never more than half.
- Time: twice what the voyage there and back takes, at least a month.
- Giving up costs a tenth of your trade fame, being late a fifth. In both cases he wants the advance back. What you don't have with you is taken from your account, and the rest becomes a loan.

**Examples:**

| Level | Your fleet can carry | He wants | from | Time | The goods cost | He pays in all | of it in advance | Trade fame |
|---|---|---|---|---|---|---|---|---|
| 1 | 100 | 50 Sugar | Madeira, 1.4 days | 1 month | 600 | 12,250 | 6,100 | 200 |
| 3 | 1,000 | 500 Cacao | Timbuktu, 14 days | 2 months | 25,000 | 117,800 | 11,700 | 700 |
| 5 | 3,000 | 1,500 Pearl | Hanoi, 38.3 days | 6 months | 90,000 | 1,001,200 | 100,100 | 2,000 |

- What the goods cost is for a price level of 100 % and without tax.
- The payment for the Cacao: 500 x 105, its usual price in Lisbon, is 52,500. There and back it's 28 days, 0.93 months, so 500 x 140 x 0.93 = 65,300 more.
- If your fleet can carry only 200, he wants 100 Cacao for 23,500 gold. The fame is then 700 x 100 / 250 = 280.
- If you are too late with the 500 Cacao, you pay the 11,700 back. Of 5,000 trade fame you lose 1,000.

### Transport Goods

- The head trader of this port loads his goods at once. The one in the other port pays when you arrive, at least 5,000 gold. Any goods of the same kind will do. If your ships have room for fewer, he gives you fewer.
- Time: twice the way, at least a month.
- Each unit that is missing costs you its usual price in one of the two ports, whichever is higher.
- Giving up (in any Guild) costs a tenth of your trade fame. If you are late, you lose a fifth and get no payment.
- A month after the deadline the next Market that you visit charges you for all that hasn't arrived. You keep what is on board.

**Examples:**

| Level | Your fleet can carry | Goods | to | Time | He pays | Trade fame |
|---|---|---|---|---|---|---|
| 1 | 100 | 50 Olive Oil | London, 3.8 days | 1 month | 5,000 | 100 |
| 3 | 1,000 | 500 Linen Cloth | Veracruz, 18 days | 2 months | 45,000 | 350 |
| 5 | 3,000 | 1,500 Wine | Macao, 38.6 days | 3 months | 289,500 | 1,000 |

- The payment for the Linen Cloth: 500 x 5 x 18 days. For the Olive Oil that would be 570 gold, so it's the least that he pays.
- If you bring only 450 of the 500 Linen Cloth and no more, you get 45,000 x 450 / 500 = 40,500. The 50 that are missing cost 65 each, 3,250. So 37,250 is left, and there is no fame.

### Deliver Letter

- The Guild of the target port pays at once, at least 700 gold. You don't have to go back.
- Time: twice the way, at least a month. Late: half the gold and no fame.

**Examples:**

| Level | To | Time | Payment | Trade fame |
|---|---|---|---|---|
| 1 | Venice, 7.3 days | 1 month | 1,800 | 50 |
| 3 | Rio de Janeiro, 15.6 days | 2 months | 19,500 | 200 |
| 5 | Macao, 38.6 days | 3 months | 154,400 | 500 |

The payment for the last one: 4,000 x 38.6 days.

### Collect Debt

- A sailor owes the bank 5, 10, 30, 50 or 100 gold ingots (10,000 gold each), by the level. Any bank takes them and pays you by the distance to where he was, at least 5,000 gold.
- Time: three times the way, at least a month. In any Pub of his part of the world, Treat tells you where he is.
- When you find him: with a chance of your Luck in percent he pays at once. Else he pays, runs to another port (at most ten days away) or wants a duel, each with the same chance. If he loses the duel, he pays.
- From level 2 on one debtor in three commands a merchant fleet, from level 4 on every second one a merchant or pirate fleet. They bring 1.5 times the gold and twice the piracy fame. At sea use Gossip to talk to them. If you beat their fleet, they pay.
- Late: half the gold and no fame. A month after the deadline the job is over. Giving up costs a tenth of your trade and piracy fame, after the deadline a fifth.
- If you spend the debtor's money, the bank takes what is missing from your account. If that isn't enough, you get nothing, lose half of your trade fame, and the rest becomes a loan.

**Examples:**

| Level | The debtor | He owes | Time | Payment | Trade fame | Piracy fame |
|---|---|---|---|---|---|---|
| 1 | a sailor in Venice, 7.3 days | 50,000 | 1 month | 7,300 | 100 | 100 |
| 3 | a sailor in Veracruz, 18 days | 300,000 | 2 months | 54,000 | 350 | 350 |
| 5 | a captain near Macao, 38.6 days | 1,000,000 | 4 months | 463,200 | 1,000 | 2,000 |

- The payment for the captain: 8,000 x 38.6 days x 1.5.
- With a Luck of 70 a debtor pays at once in about 70 of 100 cases. In about 10 of 100 each he pays after some talk, runs away or draws his sword.
- You have spent some of the 300,000 and bring 200,000. With 100,000 or more in your account the bank takes the rest from there, and you get your 54,000. With only 60,000 there you lose it all, get nothing, owe the bank 40,000, and half of your trade fame is gone.

### Defeat Pirates

| Level | Who | His ships | Days away |
|---|---|---|---|
| 1 | one of the weaker half | at most 2 | up to 8 |
| 2 | one of the weaker half | at most 4 | up to 8 |
| 3 | one of the weaker half | all | up to 8 |
| 4 | one of the two weakest of the stronger half | all | up to 15 |
| 5 | one of the two strongest | all | up to 15 |

- It is one pirate by name. If nobody fits, he is one of a lower level, or the list has another kind of job.
- While the job runs, he waits at sea near a port. Treat tells you in any Pub which one.
- Any Guild pays when he has lost his fleet to you: his flagship is sunk or captured, or has no crew left, or you won the duel.
- Time: twice the way and one more month. Late: half the gold and no fame. A month after the deadline the job is over.
- Giving up costs a tenth of your piracy fame, after the deadline a fifth. If somebody else beats him, there is neither payment nor penalty.

**Examples:**

| Level | The Guild of | Pirate | His ships | Time | Payment | Piracy fame |
|---|---|---|---|---|---|---|
| 1 | Caracas | Jack Raccam near Margarita, 0.5 days | 2 of 6 | 2 months | 10,000 | 100 |
| 4 | Istanbul | Idin Leis near Alexandria, 2.5 days | all 6 | 2 months | 150,000 | 700 |
| 5 | Lisbon | Khayr ad-Din near Jaffa, 9.4 days | all 7 | 2 months | 250,000 | 1,200 |

The battle itself brings fame as always, beside that of the job.

## Better missions from your ruler
`royal_missions`

- **Off:** One mission for each title. One in three is a letter or a treaty (not for the first title), else the kind goes by your greatest fame. Goods aren't paid, 2, 5 or 10 ports are wanted, discoveries bring no fame when the ruler gets them. Refusing or giving up halves all three kinds of fame.
- **On:** Still one mission for each title. How far, how much and how many goes by the title that you have now, as in the first table. Goods are paid, discoveries and treasures bring adventure fame. The first refusal in a year is free, and adventure fame is never taken.
- **Also:** It includes what the fixes "The ruler's wish for discoveries" and "The ruler's wish for a treasure" do.

| Your title | Level | Days one way | Goods cost at most | Goods, at least | Allied ports | Discoveries |
|---|---|---|---|---|---|---|
| none, Page | 2 | up to 15 | 50,000 | 200 | 2 | 50 points |
| Squire | 3 | up to 24 | 100,000 | 250 | 2 | 50 points |
| Knight | 3 | up to 24 | 100,000 | 250 | 3 | 100 points |
| Baronet, Baron | 4 | up to 35 | 200,000 | 350 | 3 | one by name |
| Viscount, Earl, Marquis | 5 | any | 300,000 | 500 | 5 | one by name |

All **examples** below are for Joao, whose ruler is in Lisbon, with the world as it is at the beginning of the game.

### Which mission you get

- 10 % are a letter and 10 % a treaty (not for the first title). The others go by your greatest fame, but one in five of them by another fame, if you have at least a quarter of what the next title needs of it.
- Trade: goods or allied ports. Piracy: a captain to beat. Adventure: discoveries, or from Squire on a treasure.
- A mission isn't about the same goods, captain or port as your last mission or your last job from a Guild.
- The first refusal in a calendar year is free. Then the ruler has nothing for you until the next month. Any other refusal, and giving up, costs half of your trade and piracy fame, after a warning.
- Beside the title you get a Letter of Marque for a captain, and a Tax Free Permit for goods. If you have your nation's already (or can have the permit for free, from Viscount on), it is that of another nation that likes you. The permit lasts half a year longer than one that you buy.

**Example:** You are a Squire with 6,000 trade fame, 3,000 piracy fame and 500 adventure fame. The next title, Knight, needs 4,500, and a quarter of that is 1,125.

- The mission is a letter with 10 %, a treaty with 10 %, goods with 32 %, allied ports with 32 % and a captain with 16 %. Your adventure fame is too low for discoveries or a treasure.
- You refuse in March: nothing happens, and in April he asks again. You refuse once more: 3,000 trade fame and 1,500 piracy fame are left, and still 500 adventure fame.

### Goods for your ruler

- He wants goods that his capital doesn't sell, such as a Guild wants on that level: 80 to 100 % of the room that your fleet has beside food and water for ten days. One time in five it is for one more ship. The first table has the least that he asks for, however small your fleet is, and what they cost at most.
- You can bring them in parts. Each time he pays half of what they cost in the nearest port that sells them, at a price level of 100 % and without tax. The Market of the capital stays open to you.
- The specialty of a port, such as Musk in Malindi, is sold out there after about four purchases. Of such goods he wants at most what three of your ships can carry.

**Examples**, with 90 % of the room:

| Your title | Room | He wants | from | They cost | He pays |
|---|---|---|---|---|---|
| Page | 290 | 260 Copper Ore | Istanbul, 8.1 days | 26,000 | 13,000 |
| Squire | 870 | 780 Cacao | Timbuktu, 14 days | 39,000 | 19,500 |
| Baronet | 2,000 | 1,200 Musk | Malindi, 25 days | 84,000 | 42,000 |
| Viscount | 3,500 | 3,150 Pearl | Hanoi, 38.3 days | 189,000 | 94,500 |

- The room of 870 is that of three Nao. Each can load 340 and needs at least 25 sailors, whose food and water for ten days are 50 barrels: 3 x 290.
- The Baronet has five ships. 90 % would be 1,800 Musk, but three of the ships carry only 1,200.
- With room for only 100 the Squire has to bring 250 Cacao anyway. He can do it in three voyages, and gets 25 gold for each unit at once.
- Gold from Timbuktu costs 700 a unit. For 100,000 gold that is 140 units, so a Squire never has to bring more of it.

### Allied ports

- So many more ports with a Market must belong to your nation than on the day when you got the mission. If it loses one meanwhile, you need one more.

**Example:** Portugal has 18 ports. For a Squire it must have 20 in the end, for a Knight 21, for a Viscount 23.

### Discoveries

- Up to Knight the ruler wants discoveries that are worth so many points together. You show all of them at one visit and get the adventure fame that a collector gives: 8 for each point, 15 for each point of the best ones, which are worth 100.
- From Baronet on he wants one certain discovery that you haven't found. A collector with whom you have a contract tells you under Rumor in which part of the world it is, and names one of the three nearest ports. If you sell it to a collector, you lose the mission.

**Examples:** (which 50 of the 98 discoveries exist is different in each game)

- For 50 points it is enough to stay in Europe and Egypt: Stonehenge near London and the Rosetta Stone in Alexandria are worth 10 each, the Khufu Pyramid up the Nile 30. Together they bring 80 + 80 + 240 = 400 adventure fame.
- For 100 points the Dodo near Quelimane is enough. It alone brings 1,500 adventure fame.
- The ruler wants the Temple of the Sun. The collector says: "The Temple of the Sun? It should be in South America, not far from Panama." In another game he may name Guatemala. The third nearest port, Rio de Janeiro, is more than 5 days farther away than the nearest one, so he never names it.
- You bring it to the ruler: 560 adventure fame. If you sell it to the collector instead, you get his gold but none of this fame, and half of your trade and piracy fame is gone.

### Treasure

- It is as far away as the level says, and brings 1,000 adventure fame beside the 100,000 gold.
- Your ruler sends you to a Guild, and that one to a guest in a Pub who has the map. The Guild is as far away as the jobs one or two levels lower go. Both ports are at most 8 days out of the way to the treasure.

**Examples:** (where the treasures are is different in each game)

| Your title | The treasure | The Guild of | The guest in | From there | In all | Straight there |
|---|---|---|---|---|---|---|
| Squire | 4.5 days from Sofala | Luanda, 12.4 days | San Jorge, 3.5 days | 9.2 days | 25.1 days | 17.1 days |
| Baronet | beside Diu | Sofala, 21.7 days | Goa, 7.6 days | 2.5 days | 31.8 days | 31.8 days |
| Viscount | 2.4 days from Bankao | Ceylon, 29.7 days | Calicut, 1.2 days | 8 days | 38.9 days | 36 days |

### Letters and treaties

- **Letter:** You fetch it from the Guild of a distant port, which doesn't belong to the other nation if possible. Then you bring it to the other ruler.
- **Treaty:** The other ruler signs it and names the port whose Guild has to read it out. It is one of his own ports if at least four of them are at the right distance.
- The level says how far that port is from where you hear of it, so for a treaty from the other capital. The whole voyage takes at most 37, 60 or 87 days (levels 2 to 4).

**Examples:**

| Your title | Mission | First to | then to | and home | In all |
|---|---|---|---|---|---|
| Page | letter | San Jorge, 9.3 days | Genoa, 11.5 days | 4.1 days | 24.9 days |
| Squire | letter | Veracruz, 18 days | Genoa, 21.7 days | 4.1 days | 43.8 days |
| Baronet | letter | Goa, 29.2 days | Istanbul, 35.4 days | 8.1 days | 72.7 days |
| Viscount | letter | Zeiton, 39.2 days | Amsterdam, 43.9 days | 4.5 days | 87.6 days |
| Page | treaty | Seville, 1.1 days | Santo Domingo, 13.4 days | 12.7 days | 27.2 days |
| Squire | treaty | London, 3.8 days | Veracruz, 20.5 days | 18 days | 42.3 days |
| Baronet | treaty | Genoa, 4.1 days | Goa, 31.4 days | 29.2 days | 64.7 days |
| Viscount | treaty | Istanbul, 8.1 days | Cairo, 40.2 days | 34 days | 82.3 days |

### A captain to beat

- He goes by your **piracy fame**, with the limits of the Guild jobs, not by your title. How strong a captain is: the durability of all his ships x all their guns x (his Battle Level + 50) / 10,000, for a merchant a third of that. The levels 2 to 5 begin at 110, 250, 600 and 970.
- He is of the nation that is the enemy of your own. If nobody there fits, he is of the one that your nation likes least, and pirates count as one.
- Mostly he is no farther away than a job of that level. On levels 3, 4 and 5, 20, 40 and 60 % are far away on purpose: as far as the jobs of this level or of the one below.
- He waits at sea near a port that any Pub knows. If somebody else beats him, the ruler names another one.

**Examples:** (Portugal's enemy is Turkey. It likes the pirates least after that.)

| Piracy fame | Level | Captain | He is | near | Ships | How strong |
|---|---|---|---|---|---|---|
| 300 | 1 | Thomas Grisham | a British merchant | Copenhagen, 6.2 days | 7 | 107 |
| 1,000 | 2 | Malik Yasale | a Turkish merchant | Bissau, 6.1 days | 7 | 142 |
| 5,000 | 3 | Pierre Lugulan | a pirate | Santo Domingo, 12.7 days | 7 | 589 |
| 15,000 | 4 | Jack Raccam | a pirate | Margarita, 11.8 days | 6 | 899 |
| 15,000 | 4 | Louis Scott | a pirate | Ceylon, 29.7 days | 6 | 617 |
| 30,000 | 5 | Khayr ad-Din | a pirate | Jaffa, 9.4 days | 7 | 1,550 |
| 30,000 | 5 | Mohommed Syarook | a pirate | Sunda, 34.5 days | 7 | 1,660 |

Turkey and Spain have strong war fleets, too, but Joao's own story still needs them. He gets them as a target only when it doesn't any more.

## Better ships from your ruler
`ruler_ships`

- **Off:** If your nation likes you (130 or more), your ruler has some more ships for you each month: `minimum(title x power of the nation / 4000, 10)`. The same number decides the type, from Hansa Cog to Brigantine. They have 90 % of their durability and wait at the Shipyard.
- **On:** Each new title from Squire on brings one ship, eight in a game, whichever ruler you serve. The monthly ones are gone. Which one it is goes by the title and by your greatest fame:

| Title | Tier | Trade fame | Piracy fame | Adventure fame |
|---|---|---|---|---|
| Squire, Knight | 2 | Nao | Sloop | Sloop |
| Baronet, Baron | 3 | Carrack | Flemish Galleon | La Reale |
| Viscount, Earl | 4 | Galleon | Venetian Galeass | Venetian Galeass |
| Marquis, Duke | 5 | Barge | Full-rigged Ship | Frigate |

- The first of the two titles brings a hull of Beech (100 % durability), the second one of Copper (120 %).
- If all ships of your fleet are of a higher tier, so is the ruler's, but at most tier 4. It is never of a lower tier than the last one that you got.
- You have to ask for it: Palace > Ship. If several wait, you get the one for the lowest title first. It is brought to the dock of the Harbor there, without guns and crew. Fetch it with Moor. If the dock is full, the ship goes on waiting.
- Ships that you haven't asked for are gone at the end of a month in which your nation likes you less than 70.
- **Also:** If you switch the option on in the middle of a game, only your present title brings a ship, not the ones before it. These ships don't need any tier of "Bigger ships must be earned".

## Too much debt
`too_much_debt`

- **Off:** Only the bank cares about your debt. It stops growing at 1,000,000 gold, and what a job costs you beyond that is forgotten. If a ruler has you arrested, you lose four fifths of your debt, too.
- **On:** If you owe too much, no Guild has new jobs for you, and no Palace lets you in. Too much is more than twice what the bank lends for your title, but at least 25,000 and at most 500,000 gold:

| Title | none | Page | Squire | Knight | Baronet | Baron and higher |
|---|---|---|---|---|---|---|
| The bank lends in all | 1,000 | 11,000 | 41,000 | 91,000 | 161,000 | 251,000 and more |
| Too much is more than | 25,000 | 25,000 | 82,000 | 182,000 | 322,000 | 500,000 |

- A job that you have goes on, and so do the scenes of your own story in a Palace.
- A debt grows up to 3,000,000 gold, and an arrest doesn't lessen it.

## Bigger ships must be earned
`earned_ships`

- **Off:** You can buy any ship that a Shipyard has or can build.
- **On:** Ships have tiers from 1 to 5, for trade, war and adventure. A Shipyard sells you a ship, new or used, once you have reached its tier in **any one** of the three, or have its title.

Your own tier in each of the three is the higher one of two:

| Tier | Fame | or level |
|---|---|---|
| 2 | 500 | 9 |
| 3 | 4,500 | 13 |
| 4 | 12,500 | 17 |
| 5 | 24,500 | 21 |

- Trade: trade fame, or Navigation Level. War: piracy fame, or Battle Level. Adventure: adventure fame, or Navigation Level. Only your own levels count, not those of your mates.

| Ship | Trade | War | Adventure | or title |
|---|---|---|---|---|
| Buss | 2 | 2 | – | Page |
| Junk | 2 | 2 | 2 | Page |
| Sloop | 2 | 2 | 2 | Squire |
| Atakabune | 3 | 2 | 3 | Squire |
| Nao | 2 | 3 | 3 | Knight |
| Xebec | 3 | 3 | 4 | Knight |
| Carrack | 3 | 3 | 4 | Baronet |
| Flemish Galleon | 3 | 3 | 4 | Baronet |
| La Reale | 4 | 3 | 3 | Baronet |
| Galleon | 4 | 4 | 5 | Baron |
| Venetian Galeass | 4 | 4 | 5 | Viscount |
| Frigate | 5 | 4 | 4 | Earl |
| Tekkousen | 5 | 5 | 5 | Marquis |
| Barge | 5 | 5 | – | Marquis |
| Full-rigged Ship | 5 | 5 | – | Duke |

All other ships are of tier 1: everybody can buy them.

You can buy a ship that is **one** tier above yours, never two:

- in war, with a Letter of Marque that you carry, in every port of its nation
- in all three, in a port whose Shipyard you have invested in enough, whoever the port belongs to: 20,000 gold in all for tier 2, 50,000 for tier 3, 150,000 for tier 4, 300,000 for tier 5

- **Also:** The tier goes by your fame of the day: if you lose fame, you can lose a tier. Ships that you have, that are being built, that you capture, or that a ruler or a story gives you don't need any tier. What you invested while the option was off doesn't count. The price, and the Industry that a port needs to build a ship, are as before.

## Winning ports for your nation
`dearer_ports`

- **Off:** 1 % of support for your nation costs as much gold as the port's Economy (Market) or Industry (Shipyard) is high. Each time that your nation gets the port by your investment, you get trade fame: Economy + Industry.
- **On:**
  - 1 % costs twice as much. With an Economy of 500 that is 1,000 gold, and 75,000 for the 75 % that a nation needs to own a port.
  - Each port brings you its trade fame only the first time, whichever nation you serve then. Your nation likes you more each time, as before.
- **Also:** Economy and Industry grow by your investment as before. The option counts for pirates, too, who only take support away from others. Ports that you have won while it was off don't count as won.
