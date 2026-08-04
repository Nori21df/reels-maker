export const ALLOWED_MOTIONS = ["zoom-in", "pan-right", "zoom-out", "pan-left"] as const;
export const ALLOWED_TRANSITIONS = ["fade", "smoothleft", "dissolve"] as const;
export const MAX_NARRATION_LENGTH = 4_000;
export const MIN_SCENE_DURATION_MS = 1_000;
export const MAX_SCENE_DURATION_MS = 30_000;

export type NarrationScene = { narration: string; narrationOverride?: string | null };

export function resolveSceneNarration(scene: NarrationScene) {
  return scene.narrationOverride?.trim() || scene.narration;
}

export function joinSceneNarration(scenes: NarrationScene[]) {
  return scenes.map(resolveSceneNarration).join(" ");
}