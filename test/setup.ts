/**
 * Per-file environment for the test database.
 *
 * Set before any module reads configuration. `NODE_ENV` is what decides
 * which database the application under test connects to: the validator
 * reads `TEST_DATABASE_URL` under test and never `DATABASE_URL`
 * (see `src/config/env.validation.ts`).
 */
process.env.NODE_ENV = "test";
process.env.DATABASE_LOGGING = "false";
process.env.JWT_SECRET ??= "test-only-secret-at-least-thirty-two-characters";
process.env.CORS_ORIGINS ??= "http://localhost:3000";

/**
 * The specimen guards stay **on** for the suite, and are off in production
 * by default.
 *
 * That inversion is deliberate and is the same shape as `FEATURE_REPORTS`
 * in `features-environment.ts`. `REQUIRE_SPECIMEN_FOR_RESULTS` defaults to
 * `false` because this laboratory does not track collection
 * (`docs/UI_IMPLEMENTATION_PLAN.md` §V) — but the guards it governs are the
 * ones §R.2 found a real defect behind, so they must keep being exercised:
 * a default of off here would quietly delete `results.spec.ts` and
 * `verification.spec.ts`'s specimen cases while leaving them green.
 *
 * `specimen-free-environment.ts` turns it back off for the one suite whose
 * subject is the other position.
 */
process.env.REQUIRE_SPECIMEN_FOR_RESULTS ??= "true";

/**
 * Two-person verification stays **on** for the suite, and is off in
 * production by default — the same inversion, for the same reason.
 *
 * `REQUIRE_RESULT_VERIFICATION` defaults to `false` because this laboratory
 * signs its own results off (`docs/UI_IMPLEMENTATION_PLAN.md` §W). What the
 * setting stands down is the whole `SUBMITTED → VERIFIED` edge: the second
 * pair of eyes, `verify`'s refusal of the author, and the queue a sheet
 * waits in. Those are what `verification.spec.ts` is *about*, and they are
 * what Phase 12's hard gate rests on — a report carries verified results
 * only. A default of `false` here would leave both suites green while
 * testing a laboratory that no longer has the step.
 *
 * `unverified-environment.ts` turns it back off for the one suite whose
 * subject is the other position.
 */
process.env.REQUIRE_RESULT_VERIFICATION ??= "true";
