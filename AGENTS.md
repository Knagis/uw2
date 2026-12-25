# Working on this port

This folder is a copy: the work happens in another repo, and each checkpoint from there replaces `src/`, `scripts/`, `test/` and the configuration.
Changes made only here are lost with the next one.

## Commands
- `npm install`, then `npm run original -- <folder, zip file or address of a zip file>`: puts the files of the English DOS release into `game/`. Each is
  checked by its hash. They are not in git and must never be committed; neither are the player's saved games (`game/KOUKAI2.DAT`).
- `npm run dev`: builds, rebuilds after each change and serves the page over https at port 8080 (`PORT=...`), also for other devices. The certificate is
  signed by itself, so the browser warns the first time.
- `npm run typecheck`: the types. webpack only erases them, so a build doesn't find mistakes in them.
- `npm test`: all unit tests, some minutes on all processors. They need the original's files; the first run makes a few more from them, half a minute.
  `npm test -- test/shell.test.ts` runs one file, `--test-name-pattern=...` picks tests by name.
- A few tests are skipped, because they need recordings of the original in an emulator, which are not here.

## The code
- `src/game/` is the game, translated function by function from `MAIN.EXE`, `OPEN.EXE` and `END.EXE`. `@addr` names the original's place. It runs in a Worker and
  keeps the original's names, integer sizes and bugs.
- **It plays exactly like the original as long as no option is on.** Every fix and every other change is an option, off by default, in `src/game/main_exe/options.ts`.
- `src/shell/` is the page around it, `src/audio/` the sound, `src/inspector/` a panel that shows the game's memory (F8), `scripts/bot/` a trader who plays by himself.
- Node runs the TypeScript files directly: only syntax that can be erased, and imports with `.ts`.
- Comments that name the "decomp repo", files in `docs/` or scripts that aren't here mean private notes and tools.
