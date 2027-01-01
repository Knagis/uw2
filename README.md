# Uncharted Waters 2 - New Horizons

![Genoa](docs/screenshots/town.png)

[<img src="docs/screenshots/sea-summer.png" width="200" alt="The Cape of Good Hope in summer" title="The Cape of Good Hope in summer">](docs/screenshots/sea-summer.png)
[<img src="docs/screenshots/sea-winter.png" width="200" alt="Athens in winter" title="Athens in winter">](docs/screenshots/sea-winter.png)
[<img src="docs/screenshots/battle.png" width="200" alt="A battle" title="A battle">](docs/screenshots/battle.png)<br>
[<img src="docs/screenshots/pub.png" width="200" alt="Joao and Rocco in the Pub" title="Joao and Rocco in the Pub">](docs/screenshots/pub.png)
[<img src="docs/screenshots/duel.png" width="200" alt="Joao in a duel with the pirate Jack Raccam" title="Joao in a duel with the pirate Jack Raccam">](docs/screenshots/duel.png)
[<img src="docs/screenshots/intro.png" width="200" alt="Catalina in the intro" title="Catalina in the intro">](docs/screenshots/intro.png)

## How to run

The current version of the game is available at <https://knagis.github.io/uw2/>. Note the saved games are
persisted only in the browser you use to play - open Settings (F9 or the corner button in the UI) to
download the file to your device. On phones, add the game to the home screen - that should make the
storage more reliable.

## How to run locally

You will need the original DOS game files. For years now, they have been available on various abandonware
sites - search for `Uncharted Waters 2 abandonware` and you should be able to find it.

You will also need node.js 26+ (the game is purely in the browser, so node is only needed for building
and for the included server, which also automatically backs up your saved game from within the browser).

```bash
npm install

npm run original -- https://path/to/the/uw2.zip
# or
npm run original -- ./path/to/uw2.zip

npm run dev
```

Open http://localhost:8080/ and play.

To play from another device in your network, run `npm run dev -- --https` instead and open one of the
addresses it prints. The browser will show a certificate error - it is expected, the command generates
a self-signed local certificate.

## Music

By default you hear the original FM music. If you also have the CD soundtrack as MP3 files, add it with
`npm run music -- ./path/to/soundtrack.zip` and it will play instead - you can switch back in the settings.
There must be 18 files, with the track titles or numbers in their names.

## About

This is a faithful port of the DOS game from 1995 (for the English version, the Japanese came out in 1993).
While the game has been available on various abandonware sites for years now, for some reason its graphics
do not render properly in DOSBox (the sprites flicker too much), making it very hard to play.

If we can't play it in DOSBox, the next best thing is to put AI to work, decompile the game and rewrite it
to something that works on any modern machine. Thus this port came to be. Yes, it is almost fully AI work -
both decompiling the DOS game and writing the TypeScript port. The human driver participated in speccing
out the code setup of the port, squeezing out more type safety than is usual, for deciding if some findings
are bugs and should be fixed, and as a playtester.

## Compatibility

The port is fully compatible with the save games from the original. It can load any saved game from the
original and any save game it produces can then be loaded in the original.

When you download your saved games from the port, the file also includes your settings and controls, and
uploading it brings them back. The original simply ignores that part.

## Fixes

The main principle of the port was to make it a perfect match to the original. Thus, if you wish, you can
run the game exactly as it was - every smallest bug included. Every integer overflow, bad register access,
just plain wrong pointers, all of that is preserved.

However, it is reasonable to expect we don't really want to play with all the bugs, so every single bug also
has a switch to fix it. You can fix all the bugs, or if there is one that holds dear in memory, you can
leave that alone as it was.

## Convenience

In addition to bug fixes, the port also has some optional convenience features - which also can each be
enabled separately. These are various things, like sorting Auto Sail town names alphabetically, helping you
to avoid accidentally replacing Goddess figurehead with Sea Horse etc.

None of these should affect the game balance, just saving some clicks and avoiding annoyances caused by some
accidental misclicks.

The game also has autosaves now - it will automatically save in the slots 9 and 10 every 5 minutes as you
leave the port.

## Controls

Perhaps one of the most important improvements in the port. Again, every small thing can be disabled separately.

For keyboard these mostly add new shortcuts. Press J for journal, M for map etc. Adds diagonal walking with
1/3/7/9. Adds easier F1..F4 menu access.

For mouse it improves some behaviors depending on where you click, adds mouse wheel support to menus etc.
The way it is implemented also enables the game to be played via touch screen.

And finally it adds support for game pads. The game being originally released on various consoles does play
well with gamepad, but the DOS version lacked some things that prevented it being really useful - like you
could not enter a name even with the onscreen keyboard.

## Visual changes

There are very few - each can also be disabled.

The first is bit more variety for the world map. Instead of it being 100% forests, it can render mix of trees
and grasslands - and the grass look distinct in different climates. Unfortunately the forests are drawn
randomly, not derived from old maps...

Deserts are now much larger, matching their real world sizes. No more forested Sahara.

And we have snow - not just the polar ice caps, the snow will actually cover the forests and grasslands on
the map, depending on the day and month - and simulating real temperature in different places, not just hard
coding latitude.

Ships at sea can now point in all eight directions - mostly using the diagonal graphics the original game uses
in battles.

And there are clouds. Which are disabled by default, they are more questionable feature than the other changes
but some might like it, you get at least some company in the long journeys over the ocean.

[<img src="docs/world-january-small.png" width="200" alt="The world in January" title="The world in January">](docs/world-january.png)
[<img src="docs/world-july-small.png" width="200" alt="The world in July" title="The world in July">](docs/world-july.png)

## Balance changes

These require more in depth explanation, mostly as to why you might want to enable them. The guiding principle
is that these are not intended to make the game more difficult, but rather to encourage players to engage
with more of what the game has to offer.

### Cartography and Celestial Navigation in the world map

This one is kind of "just because why not".. The only objective annoyance is that if a new player doesn't know
about cartographer contracts and sail half the world before they sign up - they lose all that money and fame.
The other is an attempt to make the skills a bit more useful.

With the change, world map no longer will be updated unless the hero or the Chief Navigator has Cartography
skill. You can still sail around, but the map will stay blank. After the skill is acquired, the map doesn't
magically appear, it needs to be charted anew. However, cartographers will accept and pay for the map update
that you made before you signed the contract (but you won't be able to sell the same update to multiple people).

The other change here is that world map will not show you your position unless you have the Celestial Navigation
skill (or if your Chief Navigator does) - and have the tool for that (Quadrant, Sextant or Theodolite). Though
you will be able to see the position if you enter a port.

### Market improvements

Most players will know the Art-Carpet loop between Athens and Istanbul. After spending a couple of hours you
can earn all the money you will ever need, fully risk free. No more...

Now markets have a limited amount of money (dependent on the town Economy score - so investments matter more)
that they will spend on buying the goods. There is both a total limit and a limit for each category. This is
to encourage player to diversify the trade routes and what goods are being traded.

While running an automated bot that played the game with the goal to earn as much money as possible, it could
become ultra rich in short time by just trading Art and Carpet. With the change, it both took longer and the
optimal tactic involved almost 15 different goods.

### Better guild/ruler jobs

The reason for this is simple - guild jobs became useless and tedious after the first month in game. And
the ruler missions are sometimes laughably easy - Portugal asking to bring letter to Spain or "prove you are
a great trader - bring me 4 Iron Ore".

They are also tedious. "Deliver a letter and then come back" - most tasks required round trip, making them
rather uninviting - why do them instead of just sailing around and enjoying the game otherwise. Now most of
the jobs will be one way. When they can't be - "Buy goods" job - it will also just start in the current port.

The more important change is that the jobs now have tiers - depending on your Trade Fame or Title you will get
harder and harder jobs - but also more interesting. Well, the original also changed a bit based on the Title,
but that mostly affected reward, not the job itself.

For example, a fresh hero at the start will get simple delivery or purchase jobs that are solved in the same
area, sailing just a couple of days. But an experienced trader with 25000 fame will get tasks that bring them
half around the world - and with rewards to match - the rewards have been adjusted to make it worthwhile
activity comparing to grinding an effective trade route.

There are also improvements to avoid repeating jobs, to make sure that the jobs stay as interesting as they
can be in the constraints of the game.

This is the part that has the most difference with the original game. However, since the jobs are improvements
on the original ones, they will work when you load the game from the port into the original game - though it
will assume the original rules for the jobs.

Since these jobs also close some loopholes how abandoning jobs can pay more than completing them, it makes
use of the Debt in banks to force the payment. Normally one could just ignore debts - not anymore - accumulate
too much and neither Guilds nor the Palace will talk with you.

### Ships must be earned

In the original one can run Art-Carpet for a time and then goes to Antwerp and buys full fleet of Full-rigged
Ships. Because why would one settle for less.

The goal of this change is to try and make the mid-tier ships more useful. It adds tiers to the ships - and
requirements for the hero that must be met to buy each of them. For example, to buy Venetian Galeass one needs
either 12500 Trade or Piracy fame, 24500 Adventure fame, have Navigation Level 21 or to have a Viscount title.
While you don't meet that, one should buy Nao or Flemish Galleon that have lower requirements.

### Auto Sail improvements

In the original game, the auto sail pathfinding is... suboptimal. With this option on, the game embraces that,
but purposefully - depending on the Chief Navigator skills, the path chosen will be almost as poor as the
original game, while expert navigator will cut the perfect path, taking even winds into account. The navigator
will also plot the route based only on what has been charted in the world map. And he will let the hero know
how long the journey will be to check supplies - but if he isn't good enough, he might be slightly wrong...

### Livelier seas

The original game gets quickly quiet while at sea. The captains spend more time in pub than sailing around.
With this option, their shore time is cut in three and that means there should be around 50 fleets sailing
all the time (not the measly 18 in the original).

And much more - the fleets will now actually sail from port to port (the original just teleports
them every night), using the same rules as "Better Auto Sail". They sail according to their speed, they plot
the route according to their skills.

The merchant fleets will pick more diverse destinations, the battle fleets will become more active, escorting
the merchants or patrolling their ports, fighting others and pirates when they meet them on the sea.

Pirates get extra love as well. In the original, only two pirate fleets actively do something. The rest just
stay and drink. Now they are active. Primarily this means Tunis is much more dangerous for merchants. And the
Caribbean isn't quiet any more. But Algiers become bit safer - beaten pirates don't just move there, they will
keep raiding Caribbean merchants. On the bright side - they will now lie low for a couple of months after a
successful raid. And the strongest ones from Tunis like to travel and raid even faraway shores.

## Dedications

Huge thanks to people who have published their work on analyzing and porting this game - this was very helpful
in making this possible.

* JohanLi: [research](https://github.com/JohanLi/uncharted-waters-2-research) and [guide](https://johan.li/uncharted-waters-2)
* coldshineb: [koukai2](https://github.com/coldshineb/koukai2)

And for the tools used in the process:

* abedegno: [Exhume](https://github.com/abedegno/Exhume)
* nukeykt: [Nuked-OPL3](https://github.com/nukeykt/Nuked-OPL3)
