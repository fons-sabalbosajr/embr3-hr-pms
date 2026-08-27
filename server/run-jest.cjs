/**
 * Jest runner for Windows, without a shell wrapper.
 *
 * Jest's programmatic `jest.run()` was previously called fire-and-forget, which
 * caused two silent failures:
 *   1. The returned promise was never awaited, so the process exit code stayed
 *      0 — `npm test` reported success even when a suite failed.
 *   2. `argv` was hard-coded, so pass-through flags were dropped:
 *      `npm test -- -t "some name"` quietly ran the whole suite instead.
 * It also left Jest's programmatic plumbing referenced, producing the
 * "Jest did not exit" warning on every run.
 *
 * Spawning Jest's own CLI in a child process fixes all three: exact CLI
 * semantics, faithful exit codes, and a clean teardown. `process.execPath` +
 * a resolved bin path keeps it shell-free and safe on Windows paths with spaces.
 */
const { spawnSync } = require("child_process");
const path = require("path");

/**
 * Locate Jest's CLI entry point. Jest 29 exposes it through its `exports` map as
 * "./bin/jest" (without the extension), so the plain file path is NOT
 * resolvable; older layouts differ again. Fall back to deriving it from the
 * package root so a Jest upgrade cannot silently break `npm test`.
 */
const resolveJestBin = () => {
  try {
    return require.resolve("jest/bin/jest");
  } catch {
    const pkgPath = require.resolve("jest/package.json");
    const bin = require(pkgPath).bin;
    const rel = typeof bin === "string" ? bin : bin?.jest;
    if (!rel) throw new Error("Could not locate the Jest CLI entry point.");
    return path.resolve(path.dirname(pkgPath), rel);
  }
};

const jestBin = resolveJestBin();

// `--runInBand` stays the default (these suites share an in-memory MongoDB and
// must not run concurrently), but an explicit flag from the caller wins.
const passthrough = process.argv.slice(2);
const args = [jestBin];
if (!passthrough.some((a) => a === "--runInBand" || a === "-i")) {
  args.push("--runInBand");
}
args.push(...passthrough);

// ESM test files need the VM-modules flag in the child process too.
const nodeOptions = process.env.NODE_OPTIONS || "";
const env = {
  ...process.env,
  NODE_OPTIONS: nodeOptions.includes("--experimental-vm-modules")
    ? nodeOptions
    : `${nodeOptions} --experimental-vm-modules`.trim(),
};

const result = spawnSync(process.execPath, args, { stdio: "inherit", env });

if (result.error) {
  console.error("Failed to start Jest:", result.error.message);
  process.exit(1);
}

// A signal-terminated child reports status === null; surface that as a failure
// rather than a silent pass.
process.exit(result.status === null ? 1 : result.status);
