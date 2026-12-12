# Vendored Files

Studio installs the engine and checks campaigns against files kept here and in `schemas/`, so that
installing needs no GitHub Packages token. `npm test` fails when the two name different engine
versions; see `scripts/check-schema-version.ts`.

| File | Source | SHA-256 |
|---|---|---|
| `vendor/the-running-dev-game-engine-0.19.0.tgz` | `npm pack @the-running-dev/game-engine@0.19.0` from GitHub Packages; identical to the archive SubZeroDev.ServiceContract vendors | `614a5e276495420ff72133c4d5447736c93c33cca1363391c27fe6d01dffadbf` |
| `schemas/content-contract/v2/campaign.json` | SubZeroDev.ServiceContract at `c76cbcc88ac500fb6c4a3cfb649ded991c831a97`, generated from engine 0.19.0 (166,094 bytes) | `519a2f2e6e43664502c709eb0e85461a92afc493e37b7da2940b3b8207d44788` |

To move to a new engine, replace both together: pack the new engine version into `vendor/`, point
`package.json` at it, copy the schema ServiceContract generated from that version, and update this
table.
