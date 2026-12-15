# Vendored Files

Studio installs the engine and checks campaigns against files kept here and in `schemas/`, so that
installing needs no GitHub Packages token. `npm test` fails when the two name different engine
versions; see `scripts/check-schema-version.ts`.

| File | Source | SHA-256 |
|---|---|---|
| `vendor/the-running-dev-game-engine-0.19.2.tgz` | `npm pack @the-running-dev/game-engine@0.19.2` from GitHub Packages; identical to the archive SubZeroDev.ServiceContract vendors | `85bc25f09da2f5ce9f17062b3190d1e4d3c7153e7e2443ab744e9db9471d0624` |
| `schemas/content-contract/v2/campaign.json` | SubZeroDev.ServiceContract at `6f3a1c39546aceb12d4eb1e4cd86bc6f8945e8e7`, generated from engine 0.19.2 (166,094 bytes) | `ef860941e9a9dd428f18a2400a780baa72e44ad5188eac9361e4c3888e47b6f6` |

To move to a new engine, replace both together: pack the new engine version into `vendor/`, point
`package.json` at it, copy the schema ServiceContract generated from that version, and update this
table.
