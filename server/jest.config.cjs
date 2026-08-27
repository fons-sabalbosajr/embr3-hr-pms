module.exports = {
  testEnvironment: 'node',
  transform: {},
  // Runs before the test framework and before any test module is imported, so
  // it can neutralise the production values in server/.env (see the file).
  setupFiles: ['<rootDir>/tests/env.setup.cjs'],
  // Registers a global afterAll that releases module-level singletons.
  setupFilesAfterEnv: ['<rootDir>/tests/teardown.setup.js'],
};
