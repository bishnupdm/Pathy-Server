// Imported before anything else by `specimen-free.spec.ts`, and that
// ordering is the whole point of the file.
//
// `REQUIRE_SPECIMEN_FOR_RESULTS` is read by `validateEnvironment` while
// `src/config/configuration.ts` is being imported, so a suite that assigns
// it in `beforeAll` is far too late — the same trap `environment.ts`
// documents for `FILE_STORAGE_ROOT`. ESM evaluates imports in declaration
// order, so a spec that imports this module first gets the value in place
// before the application is reached.
//
// This lives beside `environment.ts` rather than inside it because it is
// the *opposite* of what every other suite wants: `setup.ts` turns the
// specimen guards on so they keep being exercised, and this one suite is
// about the position a deployment actually ships in.
export * from "./environment.js";

process.env.REQUIRE_SPECIMEN_FOR_RESULTS = "false";
