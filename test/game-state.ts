// The state of the game after its start, as far as drawing needs it: files, memory blocks and open data files.
import { mem_init } from "../src/game/kl/mem/mem.ts";
import { setGfxTrace } from "../src/game/machine/gfx_trace.ts";
import { host } from "../src/game/machine/host.ts";
import { ram, RAM_SIZE } from "../src/game/machine/mem.ts";
import { game_alloc_blocks } from "../src/game/main_exe/core/blocks.ts";
import { file_open_graph_dat, text_open_message_files } from "../src/game/main_exe/core/files.ts";
import { loadMainResources } from "../src/game/main_exe/load.ts";
import { attachGameFiles, gameFile } from "./dos-state.ts";
import { TestDevice } from "./test-device.ts";

export function startGame(): void {
    ram.attach(new ArrayBuffer(RAM_SIZE));
    attachGameFiles();
    loadMainResources(gameFile("MAIN.EXE"));
    setGfxTrace(undefined);
    host.attach({ key: () => 0, sound: () => 0xFFFF, io: () => 0 }); // a PC without a sound chip
    text_open_message_files();
    mem_init();
    game_alloc_blocks();
    file_open_graph_dat();
    host.attach(new TestDevice([]));
}
