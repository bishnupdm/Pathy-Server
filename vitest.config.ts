import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.spec.ts"],
    globalSetup: ["test/global-setup.ts"],
    setupFiles: ["test/setup.ts"],
    // Isolation tests share one PostgreSQL database and truncate between
    // cases, so they must not run concurrently.
    fileParallelism: false,
    hookTimeout: 60_000,
    testTimeout: 30_000,
  },
});

// NestJS resolves providers from decorator metadata. Vitest 5 transforms with
// oxc, which reads `experimentalDecorators` and `emitDecoratorMetadata`
// straight from tsconfig.json — so no transform options are set here. An
// `esbuild:` block would be silently ignored.
