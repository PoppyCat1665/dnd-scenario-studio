# Project: VoyageScript P2P Multiplayer & Localized Combat Encounters (`vdev-1`)

## Architecture
- **Target Branch**: `vdev-1` (`bd325dd`, `v2.8.0-dev20`, includes BYOK AI DM: `src/types/aiDm.ts`, `src/engine/aiDmEngine.ts`, `src/components/AiDmDrawer.tsx`).
- **Compiler & Hosting Constraints**: `tsconfig.app.json` (`erasableSyntaxOnly: true`, `verbatimModuleSyntax: true`, `noUnusedLocals: true`, `noUnusedParameters: true`), `vite.config.ts` (`base: './'` for static GitHub Pages). No `enum` or constructor parameter properties.
- **P2P Transport**: `trystero` (serverless WebRTC over public Nostr/Torrent relays) with Host-Authoritative Star Topology, `?mode=play&room=<code>` invite links, chunked `Scenario` transfer (`~16KB` `ScenarioChunk`), and persistent `controllerId` in `sessionStorage` for reconnect recovery.
- **Split World State & Singleplayer Parity**: Per-hero world coordinates (`HeroWorldState`) and `encounterId: string | null` + `encounters: Record<string, CombatEncounter>` anchored to `combatTile`. Singleplayer runs the exact same engine locally with `controllerId: 'local'` for all heroes.
- **Post-Action Join-In Boundary**: Free-roaming heroes/enemies stepping onto `combatTile` enqueue `PendingJoiner`s; `runLifecycleAndAdvance` drains `pendingJoiners` after `endingActor`'s action & `onTurnEnd`, executing SP-weighted `tossCoin` + `onAmbush` (random living enemy) + `onCombatEnter` (heroes only) and 3-tier advantage queue insertion (`advantage` / `normal` / `disadvantage`).
- **BYOK AI DM Host Authority**: Only the Host invokes `aiDmEngine.ts`; peers send `FreeRoamInteractIntent` (`interactKind: 'ai_dm_prompt'`) and receive updated `aiMessages`, `dmWorldNotes`, and world state in `WorldSnapshot`.

## Code Layout
- `src/types/scenario.ts`: Core scenario, `Character`, `Enemy`, `ScenarioRules`, `MapPlacement`, `CombatantState`, `HeroWorldState`, `CombatEncounter`, `PendingJoiner` types.
- `src/types/multiplayer.ts`: P2P `LobbyState`, `RoomPlayer`, `PeerIntent`, `HostBroadcast`, `WorldSnapshot`, `AmbushEventPayload` types.
- `src/types/aiDm.ts`, `src/engine/aiDmEngine.ts`, `src/components/AiDmDrawer.tsx`: Existing `vdev-1` BYOK AI DM system.
- `src/engine/encounterEngine.ts`: Pure/testable split-world encounter engine (proximity pull `aggroRadius`, enemy AI target filtering `encounterId === null`, kiting/walk-in detection, `pendingJoiners` post-action drain, SP coin flip, `onCombatEnter`/`onAmbush`, 3-tier advantage queue insertion, reconnect teleport/buffer).
- `src/engine/p2pTransport.ts`: Serverless `trystero` room transport, chunked scenario transfer, reconnect token & snapshot/intent channels.
- `src/components/MultiplayerLobby.tsx`: Pre-game lobby UI for `.vss` hero draft (1 hero per connected player, claim/lock, Host start).
- `src/components/EntityCreator.tsx`: Character editor UI (`onCombatEnter`, `onAmbush` `<EffectBuilder>` slots supporting Blocks, Script, Visual Graph).
- `src/components/PlayAdventure.tsx`, `src/components/PlayerWindow.tsx`, `src/App.tsx`: Runtime integration of M2 + M3, peer `controllerId` control gating, smooth post-action UI transitions, synced ambush/walk-in rendering, Host-only AI DM routing.
- `src/engine/__tests__/*.test.ts`: Vitest unit/integration tests.
- `tests/e2e/` (or Vitest/Playwright E2E suite per `TEST_INFRA.md`): Opaque-box E2E test suite.

## Feature Inventory
Every Survey feature assigned a milestone (none unassigned).
| # | Feature | Description | Milestone | Source |
|---|---------|-------------|-----------|--------|
| 1 | Shared Schemas & Script Types | `onCombatEnter`, `onAmbush`, `controllerId`, `encounterId`, `aggroRadius`, `HeroWorldState`, `CombatEncounter`, `PendingJoiner`, `PeerIntent`, `HostBroadcast`, `LobbyState` | M1 | `ORIGINAL_REQUEST.md` §1-7, Architect |
| 2 | Character Script Editor & `.vss` Serialization | `Character On Combat Enter Script` & `Character On Ambush Script` in `EntityCreator.tsx` (Blocks, Script, Visual Graph) & `apiDocs.ts` | M1 | `ORIGINAL_REQUEST.md` §5, Survey 2 |
| 3 | Single-Grid Localized Combat & Proximity Pull | `aggroRadius` pull into `CombatEncounter` anchored on `combatTile`; split world state for free-roam vs locked units | M2 | `ORIGINAL_REQUEST.md` §3, Survey 3 |
| 4 | Free-Roam Enemy Patrol & Aggro Chase | Patrol/chase ignores `encounterId !== null`; kiting chasing enemy onto `combatTile` buffers enemy walk-in | M2 | `ORIGINAL_REQUEST.md` §4, Survey 3 |
| 5 | Dynamic Mid-Combat Join-Ins & SP Coin Flip | Hero exact `combatTile` post-action buffer + SP-weighted coin flip (`onAmbush` random enemy on Heads, `onCombatEnter` always); enemy walk-in without scripts | M2 | `ORIGINAL_REQUEST.md` §6, Survey 2 & 3 |
| 6 | 3-Tier Advantage Turn Queue Insertion | Advantage (end of side's current block), Normal (current queue position after acting unit), Disadvantage (bottom of turn order) | M2 | `ORIGINAL_REQUEST.md` §7, Survey 3 |
| 7 | Singleplayer Parity | Local execution on exact same engine with `controllerId: 'local'` | M2, M4 | `ORIGINAL_REQUEST.md` §1 |
| 8 | Serverless P2P Networking (`trystero`) | Host-authoritative star topology, Room Codes / `?mode=play&room=` invite links, chunked `.vss` scenario sync, static GitHub Pages compatible | M3 | `ORIGINAL_REQUEST.md` §1, Architect |
| 9 | Multiplayer Lobby & Hero Draft | `.vss` roster draft, 1 hero per player, lock/grey out claimed heroes, unclaimed heroes benched/unspawned on start | M3 | `ORIGINAL_REQUEST.md` §2, Architect |
| 10 | Reconnect Recovery | Persistent `controllerId`, auto re-bind to claimed hero, teleport to Host's grid tile, buffer into Host's active encounter if in combat | M3, M4 | `ORIGINAL_REQUEST.md` §1, Architect |
| 11 | Client/Sync UI & Host AI DM Routing | Enforce `controllerId` control, smooth post-action free-roam ↔ combat UI transition, synced ambush/walk-in VFX/logs, Host-only BYOK AI DM via `FreeRoamInteractIntent` | M4 | `ORIGINAL_REQUEST.md` §1, Architect |

## Milestones
| # | Name | Scope | Dependencies | Status |
|---|------|-------|-------------|--------|
| M1 | Schemas & Character Script Hooks | `src/types/scenario.ts`, `src/types/multiplayer.ts`, `src/components/EntityCreator.tsx`, `src/data/apiDocs.ts`, unit tests for script hooks & `onAmbush` random enemy targeting | none | DONE (4574db58ce2c501c18f675ee59e87cbc) |
| M2 | Split-World Combat & Join-In Engine | `src/engine/encounterEngine.ts` + comprehensive unit tests (proximity pull, enemy AI filtering, kiting, post-action join buffer, SP coin flip, `onCombatEnter`/`onAmbush`, 3-tier advantage insertion, reconnect helper, `controllerId: 'local'` parity) | M1 | DONE (9de24244e03059b8c606aa1f5eb41a93) |
| M3 | Serverless P2P Transport & Lobby | Install `trystero`, `src/engine/p2pTransport.ts`, `src/components/MultiplayerLobby.tsx`, room codes/invite links, `.vss` 1-hero-per-player draft, chunked scenario sync, reconnect recovery + unit tests | M1 | DONE (ee5f768132e5125e119533cc52302afe) |
| M4 | PlayAdventure & App Integration | Wire M2 + M3 into `src/App.tsx`, `src/components/PlayerWindow.tsx`, `src/components/PlayAdventure.tsx` (Host authority, peer `controllerId` gating, post-action UI transitions, synced ambush/walk-in rendering, Host-only BYOK AI DM) | M2, M3 | DONE (fa8c58fd9b7c0e4e26772d19f7be27d2) |
| E2E | E2E Testing Track | Requirement-driven opaque-box E2E test infrastructure & Tiers 1-4 test suite (`TEST_INFRA.md`, `TEST_READY.md`) | none | DONE (33238c1254a5d3f6d81975fd8adb8457) |
| M5 | Final Milestone | Phase 1: Pass 100% E2E tests (Tiers 1-4); Phase 2: Adversarial coverage hardening (Tier 5) | M4, E2E | IN_PROGRESS |

## Interface Contracts
### `M1` (`src/types/scenario.ts`, `src/types/multiplayer.ts`) ↔ `M2`, `M3`, `M4`
- `Character` & `CombatantState`: `onCombatEnter?: EffectBlock[]`, `onAmbush?: EffectBlock[]`, `controllerId?: string`, `encounterId?: string | null`.
- `ScenarioRules` & `MapPlacement`: `aggroRadius?: number`.
- `HeroWorldState`, `CombatEncounter`, `PendingJoiner`, `EncounterAdvantageState` (`'advantage' | 'normal' | 'disadvantage'`).
- `LobbyState`, `RoomPlayer`, `PeerIntent`, `HostBroadcast`, `WorldSnapshot`, `AmbushEventPayload`.

### `M2` (`src/engine/encounterEngine.ts`) ↔ `M4` (`PlayAdventure.tsx`)
- Pure/deterministic state transition functions accepting current world/encounter state + RNG + callbacks and returning updated `encounters`, `heroWorlds`, `combatants`, `liveEnemies`, `ambushEvents`, and `logs`.
- `createEncounterFromProximity(...)`, `tickFreeRoamEnemies(...)`, `enqueueTileJoiners(...)`, `drainPendingJoinersPostAction(...)`, `insertIntoTurnQueueByAdvantage(...)`, `reconnectHeroToHost(...)`.

### `M3` (`src/engine/p2pTransport.ts`, `src/components/MultiplayerLobby.tsx`) ↔ `M4` (`App.tsx`, `PlayerWindow.tsx`, `PlayAdventure.tsx`)
- `createP2PRoomSession({ role, roomCode, controllerId, displayName, onIntent, onBroadcast, onPeerJoin, onPeerLeave })`.
- `<MultiplayerLobby ... onStartMatch={(lobbyState, claimedHeroes) => ...} />`.
