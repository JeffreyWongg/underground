# resources/geo: offline IP databases

Lane: collector (read by `src-tauri/src/collector/net/geo.rs`).

Holds DB-IP's free **IP to Country Lite** and **IP to ASN Lite** databases in MMDB format, used to turn a remote address into a destination (organisation and country) without any online lookup. The `.mmdb` files are not in git (about 18 MB, a new release every month): run `./fetch.sh` once after cloning, and again to update.

- Source: https://db-ip.com/db/lite.php (monthly releases).
- Licence: Creative Commons Attribution 4.0 International (CC BY 4.0). Redistributing the files inside the app is allowed with attribution.
- **Attribution required:** the app must credit DB-IP.com for the data, e.g. "IP Geolocation by DB-IP" linking to https://db-ip.com (in the About or Settings panel, and in the README).
- The country file has no coordinates, so bearings use one position per country from Natural Earth (public domain), built into `src-tauri/src/collector/net/countries.rs`.
- Chosen over IPinfo Lite (2026-12-21): IPinfo's terms of service forbid redistributing its database inside a product without a separate licence, and downloads need an account token.

Current files: `dbip-country-lite-2026-12.mmdb` (MD5 7e1ded689363cdb717d68a6fa678accb), `dbip-asn-lite-2026-12.mmdb` (MD5 983d8fd3a2f05b0fb691fd7a08c5426a), both matching DB-IP's published checksums.

If the files are missing the app still runs: destinations fall back to `unknown`, and `feature_off` says so.
