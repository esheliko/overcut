// Which CI parts a change needs (issue #327). Used by the `changes` job in .github/workflows/ci.yml; tested in tests/unit/ci-changes.test.ts.
//   node scripts/ci-changes.mjs <base-sha>   -> prints the changed files and appends docs=, rust=, code= to $GITHUB_OUTPUT
// Any doubt (no base, git error, no files) runs everything.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { basename } from 'node:path';

// Prose only: build, smoke and unit tests never read it.
const DOC = /^docs\/|\.md$/;
// Read by lint (rules sync), hooks or unit tests even when they are Markdown: never "just docs".
const ALWAYS_CHECKED = /^(CLAUDE\.md$|process\/|\.claude\/)/;
// Shipped app unaffected (same set deploy-web skips).
const NOT_APP = /^(docs\/|process\/|\.claude\/)|\.md$/;
// Rust tests, rustfmt and clippy need to run.
const RUST = /^(crates\/|Cargo\.(toml|lock)$|rust-toolchain|\.cargo\/|config\/|tests\/fixtures\/|\.github\/workflows\/ci\.yml$)/;

const ALL = { docs: false, rust: true, code: true };

// Pure. `referenced(file)` says whether a test or script mentions the file (then it is checked, not skipped).
// docs: only prose changed, skip everything but the `changes` job. rust: run Rust tests and lint. code: build and smoke the app.
export function classify(files, referenced = () => false) {
  if (!files.length) return { ...ALL };
  const docs = files.every((f) => DOC.test(f) && !ALWAYS_CHECKED.test(f) && !referenced(f));
  return { docs, rust: files.some((f) => RUST.test(f)), code: files.some((f) => !NOT_APP.test(f)) };
}

const git = (...a) => execFileSync('git', a, { encoding: 'utf8' });

// A test or script names the file (by base name, so path.join(...) uses count too).
function referencedInRepo(file) {
  try { git('grep', '-qF', basename(file), '--', 'tests', 'scripts', 'package.json', ':!scripts/ci-changes.mjs', ':!tests/unit/ci-changes.test.ts'); return true; } catch { return false; }
}

function main() {
  const base = process.argv[2] ?? '';
  let out = { ...ALL };
  if (base && !/^0+$/.test(base)) {
    try {
      git('fetch', '-q', '--depth=1', 'origin', base);
      const files = git('diff', '--name-only', base, 'HEAD').split('\n').filter(Boolean);
      console.log(files.slice(0, 40).join('\n') + (files.length > 40 ? `\n… ${files.length - 40} more` : ''));
      out = classify(files, referencedInRepo);
    } catch (e) { console.log(`could not diff against ${base}, running everything: ${e.message}`); }
  }
  console.log(`docs-only: ${out.docs}, rust: ${out.rust}, app (build+smoke): ${out.code}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(out).map(([k, v]) => `${k}=${v}\n`).join(''));
}

if (import.meta.url === `file://${process.argv[1]}`) main();
