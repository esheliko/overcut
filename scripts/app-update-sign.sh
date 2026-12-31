#!/usr/bin/env bash
# Signs <dist>/app-update/files.json with the Android family key (docs/features/updates.md), writing files.json.sig (base64 RSA-SHA256).
# The phone app accepts an update only when this signature checks out against the certificate that signed the installed APK, so the
# repo being public does not let anyone else publish an update. Env: KS_B64, KS_PASS, KS_ALIAS (the ANDROID_KEYSTORE_* secrets).
# Without them it does nothing (the phones then simply keep the version they have) and says so. The key only ever lives in $RUNNER_TEMP.
set -euo pipefail
dist="${1:-apps/web/dist}"
f="$dist/app-update/files.json"
[ -f "$f" ] || { echo "::error::$f is missing (scripts/app-update-files.mjs runs after vite build)"; exit 1; }
if [ -z "${KS_B64:-}" ] || [ -z "${KS_PASS:-}" ] || [ -z "${KS_ALIAS:-}" ]; then
  echo "::warning::No ANDROID_KEYSTORE_* secrets: the app update is not signed, so phones keep their version (DEPLOYING.md > Android signing)."
  exit 0
fi
tmp="$(mktemp -d "${RUNNER_TEMP:-/tmp}/sign.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT
echo "$KS_B64" | base64 -d > "$tmp/ks"
# Any keystore type keytool reads (PKCS12 or JKS) -> PKCS12 -> PEM key for openssl.
keytool -importkeystore -noprompt -srckeystore "$tmp/ks" -srcstorepass:env KS_PASS -srcalias "$KS_ALIAS" -srckeypass:env KS_PASS \
  -destkeystore "$tmp/k.p12" -deststoretype PKCS12 -deststorepass:env KS_PASS -destkeypass:env KS_PASS >/dev/null 2>&1
openssl pkcs12 -in "$tmp/k.p12" -nocerts -nodes -passin env:KS_PASS -out "$tmp/key.pem" 2>/dev/null
openssl dgst -sha256 -sign "$tmp/key.pem" -out "$tmp/sig.bin" "$f"
base64 -w0 "$tmp/sig.bin" > "$f.sig"
# Check it with the certificate (what the phone does), so a bad key fails here and not on the phones.
openssl pkcs12 -in "$tmp/k.p12" -nokeys -passin env:KS_PASS 2>/dev/null | openssl x509 -pubkey -noout > "$tmp/pub.pem"
openssl dgst -sha256 -verify "$tmp/pub.pem" -signature "$tmp/sig.bin" "$f" >/dev/null
echo "app-update: signed $(basename "$f") with the family key"
