# VoyageScript E2E Test Infrastructure (`TEST_INFRA.md`)

## 1. Purpose & Opaque-Box E2E Strategy
This document defines the End-to-End (E2E) testing infrastructure for **VoyageScript P2P Multiplayer & Localized Combat Encounters (`vdev-1`)**.
Tests in `tests/e2e/` are **requirement-driven and opaque-box**: they validate observable contracts from `ORIGINAL_REQUEST.md` and `PROJECT.md` without peeking into private component state or mocking away core engine rules.

The E2E harness directly exercises real production engine modules:
- `src/engine/dice.ts` (`tossCoin`, `rollDice`)
- `src/engine/scriptRunner.ts` (`executeEffectBlocks`)
- `src/engine/scriptCodec.ts` (`blocksToScript`, `scriptToBlocks`, `validateBlocks`)
- `src/engine/scenarioIO.ts` (`scenarioToZipBlob`, `importScenarioZip`, `importScenarioFile`)
- `src/engine/aiDmEngine.ts` (`rollWorldOracle`, `applyAiDmMutations`)
- `src/data/starterScenario.ts` (`STARTER_SCENARIO`)

---

## 2. Commands

| Purpose | Command | Scope |
|---|---|---|
| Run E2E Test Suite | `npx vitest run --config vitest.e2e.config.ts` | `tests/e2e/**/*.test.ts` (Node environment, 10s timeout) |
| Run Unit/Integration Tests | `npm test` | `src/**/*.test.ts` (isolated via `vitest.config.ts`, excludes `tests/`) |
| Run Linter | `npm run lint` | `oxlint` across repository |
| Typecheck & Production Build | `npm run build` | `tsc -b && vite build` |

---

## 3. 4-Tier Test Architecture

| Tier | Name | Target Volume | Focus |
|---|---|---|---|
| **Tier 1** | Feature Coverage | `>= 5` tests per feature | Happy-path & core functional contracts for all 11 features |
| **Tier 2** | Boundary & Corner Cases | `>= 5` tests per feature | Edge radii, 0/100% SP coin flip, empty queues, duplicate claims, invalid intents, disconnect mid-turn |
| **Tier 3** | Cross-Feature Pairwise | Pairwise combinations | P2P + Join-In, Kiting + Enemy Walk-In + Advantage Queue, Reconnect + Active Encounter + `onCombatEnter`, AI DM + Peer Intent + Snapshot |
| **Tier 4** | Real-World Application Scenarios | Full end-to-end journeys | Multi-player `.vss` campaign session from lobby draft -> split-world exploration -> ambush join-in -> AI DM mutation -> reconnect -> victory |

*(Note: Tier 5 Adversarial Coverage Hardening is executed in M5 Phase 2 after 100% of Tiers 1–4 pass.)*

---

## 4. Feature-to-Test-File Matrix (`PROJECT.md § Feature Inventory`)

| # | Feature | Milestone | E2E Test File(s) |
|---|---|---|---|
| 1 | Shared Schemas & Script Types | M1 | `tests/e2e/tier1_combat_encounters.test.ts`, `tests/e2e/tier2_combat_boundaries.test.ts` |
| 2 | Character Script Editor & `.vss` Serialization | M1 | `tests/e2e/tier1_combat_encounters.test.ts`, `tests/e2e/tier2_combat_boundaries.test.ts` |
| 3 | Single-Grid Localized Combat & Proximity Pull | M2 | `tests/e2e/tier1_combat_encounters.test.ts`, `tests/e2e/tier2_combat_boundaries.test.ts` |
| 4 | Free-Roam Enemy Patrol & Aggro Chase | M2 | `tests/e2e/tier1_combat_encounters.test.ts`, `tests/e2e/tier2_combat_boundaries.test.ts` |
| 5 | Dynamic Mid-Combat Join-Ins & SP Coin Flip | M2 | `tests/e2e/tier1_combat_encounters.test.ts`, `tests/e2e/tier2_combat_boundaries.test.ts` |
| 6 | 3-Tier Advantage Turn Queue Insertion | M2 | `tests/e2e/tier1_combat_encounters.test.ts`, `tests/e2e/tier2_combat_boundaries.test.ts` |
| 7 | Singleplayer Parity | M2, M4 | `tests/e2e/tier1_combat_encounters.test.ts`, `tests/e2e/tier1_p2p_lobby_reconnect.test.ts`, `tests/e2e/tier2_p2p_lobby_boundaries.test.ts` |
| 8 | Serverless P2P Networking (`trystero`) | M3 | `tests/e2e/tier1_p2p_lobby_reconnect.test.ts`, `tests/e2e/tier2_p2p_lobby_boundaries.test.ts` |
| 9 | Multiplayer Lobby & Hero Draft | M3 | `tests/e2e/tier1_p2p_lobby_reconnect.test.ts`, `tests/e2e/tier2_p2p_lobby_boundaries.test.ts` |
| 10 | Reconnect Recovery | M3, M4 | `tests/e2e/tier1_p2p_lobby_reconnect.test.ts`, `tests/e2e/tier2_p2p_lobby_boundaries.test.ts` |
| 11 | Client/Sync UI & Host AI DM Routing | M4 | `tests/e2e/tier1_p2p_lobby_reconnect.test.ts`, `tests/e2e/tier2_p2p_lobby_boundaries.test.ts` |
| — | Cross-Feature Pairwise Interactions | M1–M4 | `tests/e2e/tier3_pairwise_interactions.test.ts` |
| — | Real-World Campaign Journeys | M1–M4 | `tests/e2e/tier4_real_world_scenarios.test.ts` |
| — | Harness Sanity Smoke | Infra | `tests/e2e/harnessSmoke.test.ts` |

---

## 5. Harness & Fixture Design (`tests/e2e/harness/`)

1. **`tests/e2e/harness/scenarioFixtures.ts`**
   - Clones `STARTER_SCENARIO` and injects configurable `onCombatEnter` and `onAmbush` `EffectBlock[]` scripts on heroes.
   - Configures enemy placements with patrol paths, `roamMode: 'wander_chase'`, and `aggroRadius`.
   - Provides `.vss` ZIP round-trip helpers (`exportScenarioToVssFile`, `importScenarioFromVssFile`) backed by `src/engine/scenarioIO.ts` (`scenarioToZipBlob`, `importScenarioFile`).

2. **`tests/e2e/harness/p2pRelayHarness.ts`**
   - In-memory Host-Authoritative Star Topology P2P room simulator matching `src/types/multiplayer.ts` (`RoomPlayer`, `LobbyState`, `PeerIntent`, `HostBroadcast`, `WorldSnapshot`, `AmbushEventPayload`).
   - Generates and parses `?mode=play&room=<code>` invite links and room codes.
   - Simulates chunked `~16KB` `ScenarioChunk` transfer (`transferId`, `index`, `total`, `chunk`) and reassembly.
   - Enforces 1-hero-per-player lobby draft (claim/lock, benched unclaimed heroes on match start), peer `controllerId` gating, and `sessionStorage`-style persistent `controllerId` reconnect recovery.

3. **`tests/e2e/harness/worldHarness.ts`**
   - Deterministic split-world encounter engine harness implementing `PROJECT.md` and `ORIGINAL_REQUEST.md` contracts while calling real `src/engine/dice.ts` (`tossCoin`), `src/engine/scriptRunner.ts` (`executeEffectBlocks`), and `src/engine/aiDmEngine.ts` (`rollWorldOracle`, `applyAiDmMutations`).
   - Supports singleplayer parity (`controllerId: 'local'`), `aggroRadius` proximity pull to `combatTile`, free-roam enemy patrol/chase ignoring `encounterId !== null`, kiting onto `combatTile`, post-action `pendingJoiners` drain, SP-weighted coin-flip ambush on random living enemy + `onCombatEnter`, scriptless enemy walk-in, 3-tier advantage turn-queue insertion (`advantage`, `normal`, `disadvantage`), reconnect teleport to Host tile + encounter buffering, and Host-only AI DM intent routing.

---

## 6. Strict TypeScript Compliance
All harness and test files in `tests/e2e/` must strictly adhere to `tsconfig.app.json` compiler rules:
- `erasableSyntaxOnly: true` (no TypeScript `enum`, no parameter properties in constructors)
- `verbatimModuleSyntax: true` (use `import type` for type-only imports)
- `noUnusedLocals: true` and `noUnusedParameters: true`
- `noFallthroughCasesInSwitch: true`
