# Changelog

The first checkpoint isn't listed.

## 2027-01-01 (2)

- In ports, one click or tap is one step. Hold the button to walk on.
- The picture looks even at any window size, without checkerboards on the ground in towns. This replaces the "Smooth the picture" setting.
- Optional picture filters: MMPX, xBR, hq4x. Disabled by default, can be enabled in Settings.

## 2027-01-01

- Compass and steering wheel: increased area that registers clicks/touches.
- Holding the button to walk or steer no longer activates the menu buttons or activates destination mode (click the center of the steering wheel for that).
- Rapid clicks no longer pile up (for example, they would previously register as movement after finishing a dialogue).
- The arrow pointers point with their tip.
- Added screenshots to README.

## 2026-12-30 (2)

- **What each option does:** `docs/` describes every fix, convenience and balance change with its numbers and examples, and has maps of the world in January and July.
- **Livelier seas** (Balance): pirates with much better ships than yours now hunt you sometimes, not never.
- **Losing half your fame** is a convenience now, not a fix. If you had it on, it stays on.
- **Heroes look like themselves in duels** is part of "Visual flourish" now, not a convenience.
- **Where to buy the goods for a job:** a Market only names ports that you have visited, otherwise the region.
- **Where Cinnamon and Ivory are sold:** a waitress names the region, and the port only if it is in her own region.
- **2 fixes are gone:** "Volleys that nobody sees" made no difference that anyone could notice, and in "How many ships are captured" the original was right.

## 2026-12-30

- **Livelier seas** (Balance): around 50 computer fleets at sea instead of 18, and they really sail instead of jumping once a day. Merchants trade with the Caribbean and India, many with an escort. War fleets patrol and go after pirates. Pirates hunt around their home ports, lie low after a robbery, and sometimes raid far away.
- **Better Auto Sail** (Balance): the better your Chief Navigator, the better the route. It only uses what is charted on your world map, and the navigator tells you how many days to expect.
- **Better ships from your ruler** (Balance): each new title from Squire on brings you a good ship. Ask for it in the Palace, then fetch it in the Harbor.
- **A head start when you flee** (Balance): nobody attacks you for a day after you flee or surrender.
- **Start screen:** "Start modern" asks the first time if you want the balance changes, and "Start original" asks if you really want no fixes and no better controls.
- **Date and time formats** follow your browser's language. You can change them in the settings under Visuals.
- **3 more fixes:** Auto Sail no longer gets stuck at coasts, stories no longer replace items that you carry, and the Duchess no longer takes Pietro's money.

## 2026-12-28

- **CD soundtrack:** if you have it as MP3 files, `npm run music` adds it, and it plays in place of the FM music. Sound effects stay as they were.
- **Ships in eight directions:** ships at sea can point diagonally, too. Part of "Visual flourish".
- **Start screen:** "Start modern" switches all improvements on, "Start original" none, "Custom" lets you choose.
- **Phones and tablets:** sound on iPhones and iPads, no black bars in small windows, the screen stays on, menus are easier to tap, and long lists can be dragged.
- **Settings in the saved games:** a downloaded KOUKAI2.DAT also has your settings and controls, and uploading it brings them back.
- **Settings:** each fix and convenience says what happens when it is off and on. The conveniences are sorted by topic.
- **14 more fixes** for bugs of the original, most of them found by JohanLi. Among them: jobs that could lock you in a port, and Ali without a title in Istanbul.
- **Hosting:** the page runs on any host with https, without special headers.
- **`npm run dev`** is at http://localhost:8080/ now. For other devices: `npm run dev -- --https`.

## 2026-12-25

- **Speed settings:** Graphics Delay and Sail Delay from the game's Options can be changed on the page, too.
- **Better Guild jobs:** a small load of goods brings less trade fame. From level 2 on, the full fame takes 200 to 500 units.
- **Better missions from your ruler:** the ruler asks for at least 200 to 500 units of goods, however small your fleet is.
