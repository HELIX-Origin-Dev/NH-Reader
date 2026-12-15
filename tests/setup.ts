/**
 * Global test setup.
 *
 * Runs before every test file. Keep it minimal — anything that only matters to
 * one area belongs in that area's suite or in `tests/helpers`, not here.
 */

// Node's default is fine for these suites; assert it explicitly so a future
// environment change is a deliberate decision rather than a surprise.
process.env.NODE_ENV = 'test';
