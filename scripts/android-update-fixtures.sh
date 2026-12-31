#!/usr/bin/env bash
# CI only (mobile.yml, android job): two test updates for the emulator smoke's self-update steps (docs/features/updates.md), signed with
# the key that signed this run's APKs (the family key, or the run's throwaway key), so the app accepts them exactly as a real update.
#   update-good:   this build's web files with one marker, build +100. The app must switch to it at the next start and keep the project.
#   update-broken: a page that never loads the editor, build +200. After two starts the app must go back to update-good.
# usage: scripts/android-update-fixtures.sh <dist> <out>   env: KS_FILE, KS_PASS, KS_ALIAS
set -euo pipefail
dist="$1"; out="$2"
build=$(node -e "console.log(JSON.parse(require('fs').readFileSync('$dist/app-update/files.json','utf8')).build)")
rm -rf "$out"; mkdir -p "$out"
export KS_B64; KS_B64="$(base64 -w0 "$KS_FILE")"
cp -r "$dist" "$out/update-good"
rm -rf "$out/update-good/app-update"
sed -i 's|<head>|<head><meta name="overcut-update-test" content="good">|' "$out/update-good/index.html"
grep -q overcut-update-test "$out/update-good/index.html"
OVERCUT_BUILD=$((build + 100)) node scripts/app-update-files.mjs "$out/update-good"
bash scripts/app-update-sign.sh "$out/update-good"
mkdir -p "$out/update-broken"
printf '<!doctype html><html><head><meta name="overcut-update-test" content="broken"><title>broken</title></head><body>broken</body></html>' > "$out/update-broken/index.html"
OVERCUT_BUILD=$((build + 200)) node scripts/app-update-files.mjs "$out/update-broken"
bash scripts/app-update-sign.sh "$out/update-broken"
echo "test updates: good $((build + 100)), broken $((build + 200)) (running $build)"
