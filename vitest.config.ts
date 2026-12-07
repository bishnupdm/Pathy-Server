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
    hookTimeout: 120_000,
    /**
     * Generous, because PostgreSQL is hosted and every query is a network
     * round trip (see "The database is managed (Neon)" in `AGENTS.md`).
     *
     * 30s was the figure from when the database was local. A trivial
     * `SELECT 1` against the Neon branch measures ~105ms from here, and the
     * heaviest cases in this suite — `disciplines.spec.ts` ordering three
     * disciplines and receiving three specimens, `delivery.spec.ts` walking
     * a report out to a public link — issue several hundred queries across
     * twenty-odd HTTP requests. They were measured at 44-77s, so 30s failed
     * them on the clock alone while every assertion in them passed.
     *
     * It is a ceiling against a hang, not a performance budget: nothing here
     * should approach two minutes, and a case that does has stopped making
     * progress rather than merely being slow.
     */
    testTimeout: 120_000,
  },
});

// NestJS resolves providers from decorator metadata. Vitest 5 transforms with
// oxc, which reads `experimentalDecorators` and `emitDecoratorMetadata`
// straight from tsconfig.json — so no transform options are set here. An
// `esbuild:` block would be silently ignored.
