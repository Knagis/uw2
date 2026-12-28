// The big scenes as descriptions, for those who draw them in another way (decomp repo, docs/port/architecture.md 12.1 G10). Read-only,
// like gfx_trace.ts. A scene reports itself when a picture of it is complete.
import type { BattleScene } from "../main_exe/battle/battle_scene.ts";
import type { DuelScene } from "../main_exe/battle/duel_scene.ts";
import type { BuildingScene } from "../main_exe/port/building.ts";
import type { TownScene } from "../main_exe/port/town_scene.ts";
import type { MapScene } from "../main_exe/sea/map_views.ts";
import type { SeaScene } from "../main_exe/sea/sea_scene.ts";

export type Scene = TownScene | SeaScene | BuildingScene | MapScene | BattleScene | DuelScene;
export type SceneListener = (scene: Scene) => void;

/**
 * Called with each new picture: `sceneShown?.(town_scene(host.irq0))`. While it's undefined, no description is made.
 * @unsaved listeners don't belong to the game
 */
export let sceneShown: SceneListener | undefined;

/** Listen to the scenes, or stop listening with undefined. */
export function setSceneShown(listener: SceneListener | undefined): void {
    sceneShown = listener;
}

/**
 * Called when the first of the intro's logos begins to appear: the page's CD soundtrack begins there (shared/music_now.ts), almost 18 seconds before the game's own music.
 * @unsaved listeners don't belong to the game
 */
export let logosBegin: (() => void) | undefined;

export function setLogosBegin(listener: (() => void) | undefined): void {
    logosBegin = listener;
}
