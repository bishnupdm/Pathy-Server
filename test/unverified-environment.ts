// Imported before anything else by `unverified.spec.ts`, and that ordering
// is the whole point of the file.
//
// `REQUIRE_RESULT_VERIFICATION` is read by `validateEnvironment` while
// `src/config/configuration.ts` is being imported, so a suite that assigns
// it in `beforeAll` is far too late — the same trap `environment.ts`
// documents for `FILE_STORAGE_ROOT`. ESM evaluates imports in declaration
// order, so a spec that imports this module first gets the value in place
// before the application is reached.
//
// This lives beside `environment.ts` rather than inside it because it is
// the *opposite* of what every other suite wants: `setup.ts` turns
// two-person verification on so the whole sign-off edge keeps being
// exercised, and this one suite is about the position a deployment
// actually ships in.
//
// The specimen guards are left as `setup.ts` sets them — **on**. The two
// settings are independent, and a laboratory that signs its own results off
// may well still receive tubes; pinning both off here would test a
// different deployment and leave `assertVerifiable`'s part in the automatic
// sign-off unexercised, which is the one guard §R.2 says must not be lost.
export * from "./environment.js";

process.env.REQUIRE_RESULT_VERIFICATION = "false";
