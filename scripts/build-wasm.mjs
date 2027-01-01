#!/usr/bin/env node
// Builds crates/wasm into packages/engine-client/wasm-pkg (ES module + .wasm), the package the web app loads.
// Needs: the wasm32-unknown-unknown target (rust-toolchain.toml installs it) and the matching `wasm-bindgen` CLI:
//   cargo install wasm-bindgen-cli --version <the version pinned in crates/wasm/Cargo.toml> --locked
// Optional: `wasm-opt` (binaryen) is used on release builds when present.   Flags: --dev (skip optimisation, faster)
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const dev = process.argv.includes('--dev');
const pinned = /wasm-bindgen\s*=\s*"=?([\d.]+)"/.exec(readFileSync('crates/wasm/Cargo.toml', 'utf8'))?.[1];
const have = spawnSync('wasm-bindgen', ['--version'], { encoding: 'utf8' });
if (have.error || have.status !== 0) { console.error(`wasm-bindgen CLI not found. Install it: cargo install wasm-bindgen-cli --version ${pinned} --locked`); process.exit(1); }
if (pinned && !have.stdout.includes(pinned)) { console.error(`wasm-bindgen CLI is "${have.stdout.trim()}" but crates/wasm pins ${pinned}: cargo install wasm-bindgen-cli --version ${pinned} --locked --force`); process.exit(1); }

const profile = dev ? 'debug' : 'release';
const run = (cmd, args, env) => execFileSync(cmd, args, { stdio: 'inherit', ...(env ? { env: { ...process.env, ...env } } : {}) });
const canOpt = !dev && spawnSync('wasm-opt', ['--version']).status === 0;
// Two packages from one crate (ADR 0003): `wasm-pkg` (no GPU code) is what the UI thread loads; `wasm-pkg/gpu` (feature `render`) is what the Workers that composite load.
// The Workers' package (2 MB compressed) is what a first visit waits for before the first picture (impatient-persona pass, 2027-01-01). It is built
// for size except the crates on the per-frame path (compositing, effects, sound, decoding, evaluating, export encoders, text): the rest (the shader
// translator, wgpu's core, JSON, SVG and font parsing) runs once or rarely. 13% smaller compressed (1.73 -> 1.51 MB at brotli 11); the same pixels
// (no fast-math either way); perf trend numbers unchanged within noise. Its own target dir, so the UI package's opt-level-3 build stays cached.
const SIZE_FIRST = ['app-render', 'app-fx', 'app-audio', 'app-media', 'app-timeline', 'app-export', 'app-text'];
const sized = (features) => !dev && features.includes('render');
const sizeFirst = (features) => (!sized(features) ? [] : ['--config', 'profile.release.opt-level="z"', ...SIZE_FIRST.flatMap((p) => ['--config', `profile.release.package.${p}.opt-level=3`])]);
for (const [features, outDir] of [[[], 'packages/engine-client/wasm-pkg'], [['render'], 'packages/engine-client/wasm-pkg/gpu']]) {
  run('cargo', ['build', '-p', 'app-wasm', '--target', 'wasm32-unknown-unknown', ...(dev ? [] : ['--release']), ...(features.length ? ['--features', features.join(',')] : []), ...sizeFirst(features)], sized(features) ? { CARGO_TARGET_DIR: 'target/gpu' } : undefined);
  run('wasm-bindgen', ['--target', 'web', '--out-dir', outDir, '--out-name', 'app_wasm', ...(dev ? ['--debug'] : []), `${sized(features) ? 'target/gpu' : 'target'}/wasm32-unknown-unknown/${profile}/app_wasm.wasm`]);
  if (canOpt) run('wasm-opt', ['-O3', '-o', `${outDir}/app_wasm_bg.wasm`, `${outDir}/app_wasm_bg.wasm`]);
}
console.log('wasm built: packages/engine-client/wasm-pkg (UI thread) and wasm-pkg/gpu (compositing Workers)');
