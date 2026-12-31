#!/usr/bin/env bash
# Makes the Android family key ONCE and stores it as the repo's three ANDROID_KEYSTORE_* secrets (DEPLOYING.md > Android signing).
# Run it in a GitHub Codespace of this repo (or any terminal with openssl and the GitHub CLI): `bash scripts/make-family-key.sh`.
# The key signs every APK (so a new one installs over the old one and keeps the projects) and every app update (docs/features/updates.md).
# The password is random and never shown; nothing is printed that would let anyone sign. It leaves a backup zip to download and keep:
# losing the key means one more uninstall on every phone some day. It refuses to replace a key that is already set.
set -euo pipefail
REPO="${OVERCUT_REPO:-esheliko/overcut}"
ALIAS=overcut
out="${OVERCUT_KEY_DIR:-$PWD}"
command -v openssl >/dev/null || { echo "openssl is missing"; exit 1; }
command -v gh >/dev/null || { echo "The GitHub CLI (gh) is missing: open a Codespace of the repo, it has both."; exit 1; }
# A Codespace's own token may not write secrets: use the person's sign-in instead.
GH() { env -u GITHUB_TOKEN -u GH_TOKEN gh "$@"; }
if ! GH auth status -h github.com >/dev/null 2>&1; then
  echo "Sign in to GitHub once (a code to paste in the browser):"
  GH auth login -h github.com -w -p https
fi
if GH secret list -R "$REPO" 2>/dev/null | grep -q '^ANDROID_KEYSTORE_B64'; then
  echo "The family key is already set on $REPO. Replacing it would stop every installed app from updating, so nothing was changed."
  exit 1
fi
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
pass="$(openssl rand -hex 24)"
# RSA 2048, valid 30 years, in a PKCS12 keystore (apksigner and keytool both read it).
openssl req -x509 -newkey rsa:2048 -sha256 -days 10950 -nodes -subj "/CN=OverCut family" -keyout "$tmp/key.pem" -out "$tmp/cert.pem" 2>/dev/null
PASS="$pass" openssl pkcs12 -export -name "$ALIAS" -inkey "$tmp/key.pem" -in "$tmp/cert.pem" -passout env:PASS -out "$tmp/overcut-family.p12"
if command -v keytool >/dev/null; then PASS="$pass" keytool -list -keystore "$tmp/overcut-family.p12" -storetype PKCS12 -storepass:env PASS -alias "$ALIAS" >/dev/null; fi
base64 < "$tmp/overcut-family.p12" | tr -d '\n' | GH secret set ANDROID_KEYSTORE_B64 -R "$REPO"
printf %s "$pass" | GH secret set ANDROID_KEYSTORE_PASSWORD -R "$REPO"
printf %s "$ALIAS" | GH secret set ANDROID_KEY_ALIAS -R "$REPO"
fp="$(openssl x509 -in "$tmp/cert.pem" -noout -fingerprint -sha256 | cut -d= -f2)"
cat > "$tmp/README.txt" <<TXT
OverCut family signing key. Keep this zip somewhere safe and private (Google Drive is fine). Never paste its contents into a chat.
overcut-family.p12 is the keystore, password.txt its password, alias: $ALIAS.
It signs every OverCut Android app and every app update. If the repo secrets are ever lost, set them again from these files:
  ANDROID_KEYSTORE_B64 = base64 of overcut-family.p12, ANDROID_KEYSTORE_PASSWORD = password.txt, ANDROID_KEY_ALIAS = $ALIAS
Certificate SHA-256: $fp
Made: $(date -u '+%Y-%m-%d %H:%M UTC')
TXT
printf %s "$pass" > "$tmp/password.txt"
( cd "$tmp" && if command -v zip >/dev/null; then zip -q "$out/overcut-family-key.zip" overcut-family.p12 password.txt README.txt; else tar czf "$out/overcut-family-key.tar.gz" overcut-family.p12 password.txt README.txt; fi )
echo
echo "Done. The three secrets are set on $REPO."
echo "Now download the backup: in the file list on the left, right-click $(ls "$out" | grep -m1 '^overcut-family-key') and pick Download."
echo "Keep it private. Then delete this Codespace (github.com/codespaces)."
