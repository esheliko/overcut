Add keys to the file of your area under `en/` (timeline, export, media, commands, inspector, diag); `en/shell.json` is shared.
`en.ts` merges them and throws on a key that appears in two files. Import the catalogue as `./en`, never a JSON file directly.
Prefix map: see the aggregator and `docs/m2.1/` notes; a new prefix goes to shell.json unless an area clearly owns it.
