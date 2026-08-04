import { describe, expect, it } from "vitest";
import { joinSceneNarration, resolveSceneNarration } from "@faceless/shared";

describe("phase 7 narration semantics", () => {
  it("uses a nonblank scene override and falls back for whitespace", () => {
    expect(resolveSceneNarration({ narration: "Original", narrationOverride: " Revised " })).toBe("Revised");
    expect(resolveSceneNarration({ narration: "Original", narrationOverride: "   " })).toBe("Original");
    expect(joinSceneNarration([{ narration: "One" }, { narration: "Two", narrationOverride: "Override" }])).toBe("One Override");
  });
});