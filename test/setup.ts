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
