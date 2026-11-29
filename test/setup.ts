/**
 * Per-file environment for the test database.
 *
 * Set before any module reads configuration, so the application under test
 * never touches the development database.
 */
process.env.NODE_ENV = "test";
process.env.DATABASE_NAME = process.env.TEST_DATABASE_NAME ?? "lms_test";
process.env.DATABASE_LOGGING = "false";
process.env.JWT_SECRET ??= "test-only-secret-at-least-thirty-two-characters";
process.env.CORS_ORIGINS ??= "http://localhost:3000";
