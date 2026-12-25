# nuked-opl3.wasm

The emulated sound chip: [Nuked-OPL3](https://github.com/nukeykt/Nuked-OPL3), commit 267ec689, unmodified, with a small wrapper, as
WebAssembly. Nuked-OPL3 is © Nuke.YKT, licence LGPL-2.1 or later: `LICENSE` in this folder. That is the licence of everything in this
folder, and of nothing else in the port.

- **Source:** `source/`. The emulator: `opl3.c` and `opl3.h`. The wrapper `wasm_wrap.c` and the few C headers in `include/` are ours; for
  the licence they count as part of the library.
- **Build:** with the C compiler of [Zig](https://ziglang.org) 0.17.1, in `source/`. The same source always gives the same bytes.
  The port's own build doesn't do this, it only takes the finished file.

  ```bash
  zig cc --target=wasm32-freestanding -O2 -nostdlib -isystem include -I . -Wl,--no-entry -Wl,-z,stack-size=16384 -Wl,--strip-all opl3.c wasm_wrap.c -o ../nuked-opl3.wasm
  ```
- **Exchange:** the page loads the file when the sound starts, so any other build with the same functions can take its place.

How it was chosen and measured: decomp repo, `docs/port/audio_wasm.md`.
