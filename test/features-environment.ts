// Imported before anything else by `features.spec.ts`, and that ordering is
// the whole point of the file.
//
// `FEATURE_REPORTS` is read by `validateEnvironment` while
// `src/config/configuration.ts` is being imported, so a suite that assigns
// it in `beforeAll` is far too late — the same trap `environment.ts`
// documents for `FILE_STORAGE_ROOT`. ESM evaluates imports in declaration
// order, so a spec that imports this module first gets the value in place
// before the application is reached.
//
// This lives beside `environment.ts` rather than inside it because it is
// the *opposite* of what every other suite wants: the phase gates must keep
// running against a deployment that has reports.
export * from "./environment.js";

process.env.FEATURE_REPORTS = "false";
