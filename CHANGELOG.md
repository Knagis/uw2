# Changelog

The first checkpoint isn't listed.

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
