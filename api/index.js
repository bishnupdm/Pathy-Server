/**
 * Vercel's entry point.
 *
 * A shim, deliberately. Vercel discovers functions by filesystem path, so
 * something has to live at `api/`; keeping it to one re-export means the
 * application itself stays in `src/` and is compiled by `nest build` with
 * the project's own tsconfig. That matters more than it looks: Vercel's
 * bundler compiles TypeScript with esbuild, which does not implement
 * `emitDecoratorMetadata` — so a `.ts` entry point here would strip the
 * type metadata Nest's injector and TypeORM's entity mapping both read, and
 * fail at runtime rather than at build.
 *
 * `dist/` is produced by the build command and is not committed.
 */
export { default } from "../dist/vercel.js";
