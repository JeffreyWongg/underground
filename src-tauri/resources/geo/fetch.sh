#!/bin/sh
# Downloads DB-IP's free Lite country and ASN databases (CC BY 4.0) into this folder.
# Usage: src-tauri/resources/geo/fetch.sh [YYYY-MM]   (default: this month)
# Compare the printed MD5s with the ones on db-ip.com/db/download/ip-to-country-lite
# and .../ip-to-asn-lite (they list the MD5 of the unzipped .mmdb).
set -eu
month="${1:-$(date +%Y-%m)}"
here="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
for kind in country asn; do
  name="dbip-$kind-lite-$month.mmdb"
  curl -sSfL -o "$tmp/$name.gz" "https://download.db-ip.com/free/$name.gz"
  gunzip "$tmp/$name.gz"
  mv "$tmp/$name" "$here/$name"
  md5 "$here/$name" 2>/dev/null || md5sum "$here/$name"
done
echo "Done. The app uses the newest file of each kind; older ones can be deleted."
