import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import { gfx_graph_draw } from "../src/game/kl/gfx/graph.ts";
import { mem_get_seg } from "../src/game/kl/mem/mem.ts";
import { type Asset, assets, type Source } from "../src/game/machine/assets.ts";
import { type DrawContext, type DrawOp, gfxContext, setGfxTrace } from "../src/game/machine/gfx_trace.ts";
import { person_ptr } from "../src/game/main_exe/core/tables.ts";
import { pic_draw_graph_record, pic_draw_ship } from "../src/game/main_exe/ui/pictures.ts";
import {
    gfx_draw_sailor_portrait, kao_draw_discovery, kao_draw_named, kao_draw_random, kao_read_part, kao_read_part_or,
} from "../src/game/main_exe/ui/portraits.ts";
import { u32 } from "../src/game/x86/int.ts";
import { startGame } from "./game-state.ts";

beforeEach(startGame);

interface Heard {
    readonly op: DrawOp;
    readonly context: DrawContext | undefined;
    /** What the picture in memory is, if it comes from there. */
    readonly source: Source | undefined;
}

/** Everything that `draw` reports. The source is looked up at once, as a listener has to. */
function listen(draw: () => void): Heard[] {
    const heard: Heard[] = [];
    setGfxTrace((op) => heard.push({
        op, context: gfxContext.current, source: op.kind === "blit" ? assets.find(op.source.seg, op.source.off, op.w * op.h * 3 >> 3) : undefined,
    }));
    draw();
    setGfxTrace(undefined);
    return heard;
}

test("a packed picture is one operation that names the file and the record", () => {
    assert.deepEqual(listen(() => pic_draw_graph_record(5, 10, 1)).map((h) => h.op), [
        { kind: "pictureDecode", x: 4, y: 50, w: 136, h: 152, picture: { kind: "graph", file: "GRAPH.DAT", record: 1 } },
    ]);
    const [ship] = listen(() => pic_draw_ship(2, 0, 3));
    assert.deepEqual(ship!.op.kind === "pictureDecode" && ship!.op.picture, { kind: "graph", file: "GRAPH.DAT", record: 31 });
    assert.deepEqual(listen(() => pic_draw_graph_record(639, 10, 1)), [], "it doesn't fit, so nothing is drawn");
    const packed = [4, 0, 1, 0, ...new Array<number>(16).fill(0), 0];
    const [unknown] = listen(() => gfx_graph_draw(0, 0, () => packed.shift()!));
    assert.deepEqual(unknown!.op, { kind: "pictureDecode", x: 0, y: 40, w: 4, h: 1, picture: undefined });
});

test("a portrait is one operation; its source is the entry in the archive", () => {
    const entry = (n: number, limit: number): Asset => ({ kind: "ls11", file: "KAO.LZW", entry: n, limit });
    const [named, ...more] = listen(() => kao_draw_named(3, 20, 17));
    assert.deepEqual([more, named!.op.kind, named!.context], [[], "blit", undefined]);
    assert.deepEqual(named!.source, { asset: entry(17, 0x780), from: 0, modified: false });
    const [discovery] = listen(() => kao_draw_discovery(3, 20, 5));
    assert.deepEqual(discovery!.source, { asset: entry(133, 0), from: 0, modified: false });
});

test("the context says whose portrait it is", () => {
    gfxContext.push({ scene: "town", port: 3 });
    person_ptr(40).portrait = 9;
    person_ptr(41).portrait = 0xC000 | (5 | (2 << 3) | (3 << 6) | (7 << 8) | (1 << 11));
    person_ptr(41).nation_flags = 0x24;
    const [own] = listen(() => gfx_draw_sailor_portrait(0, 0, person_ptr(40)));
    assert.deepEqual(own!.context, { scene: "town", port: 3, person: 40 });
    const [composed] = listen(() => gfx_draw_sailor_portrait(0, 0, person_ptr(41)));
    assert.deepEqual(composed!.context, { scene: "town", port: 3, person: 41 });
    assert.deepEqual(composed!.source, {
        asset: { kind: "face", file: "KAO.LZW", set: 4, hair: 5, chin: 2, eyes: 7, nose: 3, mouth: 1 }, from: 0, modified: false,
    });
    assert.deepEqual(gfxContext.current, { scene: "town", port: 3 });
    gfxContext.pop();
    const [stranger] = listen(() => gfx_draw_sailor_portrait(0, 0, person_ptr(40).at(-100)));
    assert.equal(stranger!.context?.["person"], undefined, "not in the table of persons");
});

test("a face from a random set says which one it was", () => {
    const sets = new Set<number>();
    for (let i = 0; i < 40; i++) {
        const [face] = listen(() => kao_draw_random(0, 0, 0xC000));
        const asset = face!.source!.asset;
        sets.add(asset.kind === "face" ? asset.set : -1);
    }
    assert.deepEqual([...sets].sort(), [0, 1, 2, 3, 4, 5, 6]);
});

test("an unfinished face is the file's data, changed where a part was added", () => {
    const seg = mem_get_seg(g.duel_canvas);
    g.kao_buf = u32(seg << 16);
    kao_read_part(0x49F01, 1, 0, 0x318);
    kao_read_part_or(0x49F01 + 0x3C00, 2, 0x1F8, 0x1B0);
    const source = { asset: { kind: "file", file: "KAO.LZW" }, from: 0x49F01 + 0x318 };
    assert.deepEqual(assets.find(seg, 0, 0x1F8), { ...source, modified: false });
    assert.deepEqual(assets.find(seg, 0, 0x318), { ...source, modified: true });
});
