import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  test: { environment: "node", coverage: { reporter: ["text", "html"] } },
  resolve: {
    alias: {
      "@faceless/ai": path.resolve("packages/ai/src/index.ts"),
      "@faceless/config": path.resolve("packages/config/src/index.ts"),
      "@faceless/db": path.resolve("packages/db/src/index.ts"),
      "@faceless/pipeline": path.resolve("packages/pipeline/src/index.ts"),
      "@faceless/queue": path.resolve("packages/queue/src/index.ts"),
      "@faceless/renderer": path.resolve("packages/renderer/src/index.ts"),
      "@faceless/shared": path.resolve("packages/shared/src/index.ts"),
      "@faceless/social": path.resolve("packages/social/src/index.ts"),
      "@faceless/storage": path.resolve("packages/storage/src/index.ts")
    }
  }
});

