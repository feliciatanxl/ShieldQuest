# Guardian progression

Chapter completion awards Guardian XP and virtual Guardian Coins. The Guardian Profile records story completions and recent rewards. Assessment scores remain in their existing private histories. Students can earn the same gameplay rewards regardless of correctness, difficulty, overtime or accessibility settings.

## Profiles and recovery

| Play mode | Identity | Persistence |
| --- | --- | --- |
| Solo | An ID generated on the device when the solo profile is first created | IndexedDB stores the profile, and each completion and reward pair. The initial balance carries forward the existing save’s coins. Legacy coins count towards the balance from the start. Lifetime coins earned count transactions recorded by the new system. |
| Ordinary multiplayer | A 256-bit random device credential scoped to the lobby endpoint. The server derives the profile key from the credential and binds it to the authenticated lobby session. | DynamoDB retains profiles and reward transactions across rooms and browser restarts. The browser retains the credential in IndexedDB and shows its last retrieved profile from the neighbourhood menu. |
| Classroom | The authenticated pseudonymous seat scoped to its classroom | The seat keeps its own profile through room reconnects. Progression rows expire with the class, and the session credential controls access until then. The main neighbourhood profile contains solo and ordinary multiplayer progression. |

The profiles are separate. An ordinary lobby resume token still authorizes the same short-lived session, even when a progression credential outlives that session. Older ordinary clients that start a session without the new device credential remain scoped to that session. Clearing browser storage removes the solo profile and the key to the ordinary multiplayer profile. If IndexedDB is unavailable, an ordinary lobby can use a temporary credential in memory. The app currently has no cross-device identity or recovery for a lost device credential. Local browser data can be edited by someone with access to the device. The server uses its own records for multiplayer balances.

Existing neighbourhood, character, SHIELD, ending and escape-room saves keep their original schema. A new profile starts at zero XP with no reward history. Starting a new local adventure on the same browser keeps the device’s progression profile. The first eligible completion under Phase 6B receives the first-completion award. Phase 6A completion records remain available without retroactive rewards.

## Chapter 1 rewards

| Event | XP | Guardian Coins |
| --- | ---: | ---: |
| First eligible completion | 200 | 80 |
| Replay completion | 50 | 20 |
| Both optional discoveries, once per profile | 30 | 10 |
| Maximum first completion | 230 | 90 |

The optional discoveries are the dropped café receipt and Auntie May’s impression. For a team, the shared notebook determines whether eligible teammates qualify for the bonus. The chapter has no distinct optional objectives. Future chapters can configure a separate optional-objective award. An unclaimed optional bonus can be earned in a replay. Ordinary replays continue to earn the reduced base award, with one award per completed run.

| Level | Cumulative XP | Rank |
| --- | ---: | --- |
| 1 | 0 | Guardian Recruit |
| 2 | 250 | Neighbourhood Scout |
| 3 | 600 | Community Helper |
| 4 | 1,050 | Community Protector |
| 5 | 1,600 | Shield Guardian |
| 6 | 2,250 | Senior Guardian |
| 7 | 3,000 | Guardian Champion |

Ranks derive from total XP. XP continues to accumulate at the current maximum level.

## Eligibility and transactions

Solo rewards start from the accepted report and the recorded ending completion. In multiplayer the authoritative room must have the filed report, completed ending event, and matching run and chapter revisions. An eligible seat must have confirmed entry and contributed a notebook discovery or made a valid submission in a cooperative story activity. Participation uses existing records and treats each valid practice submission equally, regardless of score. A temporary interruption or facilitator role release preserves eligibility while the seat remains part of the room. Explicit departure, or recovery expiry that removes a seat before completion, ends eligibility for that run.

The reward key combines the profile with the Phase 6A completion key. On the first completed-room transition, a single DynamoDB transaction conditionally writes the room, eligible profiles and their reward records. An existing receipt keeps its original amounts and award-time balance. A concurrent change to the same profile causes the writer to reread the profile and reevaluate the award. A missing response can be recovered by reading the receipt through the same authenticated profile, including after an ordinary player joins a different room. Each player receives only their own profile and receipt. The room broadcast contains the existing team summary. Classroom dashboards and CSVs still use report filing as their completion milestone.

Solo writes the profile and a completion-plus-receipt record in one IndexedDB transaction. An interrupted write can be retried from the completion screen. Browser-local solo runs are live gameplay sessions, so refreshing or closing a tab before the completion is saved can require a replay.

## Player walkthrough

1. Complete a chapter and continue through the ending. **Mission rewards** shows the base award, any new optional bonus, the total earned, your updated level and the total coin balance. The brief animation can be skipped, and reduced-motion settings disable it.
2. Return to the neighbourhood and open **Menu → Guardian Profile**. Review your avatar, rank, level, next threshold, balance, chapter completion counts and recent rewards. The profile picker also shows ordinary multiplayer progress once the browser has received it.
3. In a shared chapter, open **Guardian Profile** from the room status panel during the investigation. Classroom players see only their seat’s profile. A recovering mission screen shows the receipt retrieval status.

## Storage and verification

The existing lobby table uses `GP#` and `GR#` items for profiles and rewards. No secondary indexes or new tables are required. The message and disconnect handlers have read and conditional put access for these prefixes. Ordinary profiles have no expiry. Classroom profiles use the existing table TTL. Reward persistence adds two reads and two conditional puts per eligible identity on the completed-room transition. Private profile retrieval adds one read, or two when a run receipt is requested. The movement, assessment and facilitator monitoring paths do not poll progression balances.

Run the production checks with `npm run build`, `npm run typecheck --prefix infra/multiplayer`, `npm test --prefix infra/multiplayer`, and `npm run test:assessment-bundle --prefix infra/multiplayer`. For Chrome, use the local Vite setup in [Performance and load testing](PERFORMANCE.md), then run `npm run load:browser --prefix infra/multiplayer -- solo 2 3 4`. The browser driver records progression reads, writes and local transaction latency.

| Local check | Result |
| --- | --- |
| Solo Chrome | The first run earned 200 XP and 80 coins. After returning and refreshing, the second run earned 50 XP and 20 coins and reached Neighbourhood Scout with 250 XP and 340 coins, including the 240 legacy coins. |
| Two-player Chrome | Each classroom seat earned 200 XP and 80 coins. A fresh ordinary room awarded its own private rewards and could not retrieve the classroom receipt. |
| Three-player Chrome | Each seat earned 200 XP and 80 coins. A browser lost its initial receipt after the award committed and recovered the original run key and balance. |
| Four-player Chrome | Both optional discoveries were collected. All four eligible seats earned 230 XP and 90 coins, including a participant whose offline roles were released before completion. |
| Mobile and classroom reporting | Verified touch controls, profile and reward layouts at 320, 375 and 430 px, plus tablet and desktop layouts. The three classroom sizes produced both CSVs and retained all 54 controlled submissions. |
| Focused four-player database measurement | 36 progression record reads, including repeated receipt checks, and eight progression record writes in one completion transaction. The local in-memory commit took 1.64 ms. This sample measures the local adapter. |
| Automated and infrastructure checks | All 71 tests passed. TypeScript, production build, bundle inspection and local CDK synthesis passed. The 17 public text assets contained zero controlled-form fingerprints. The generated Lambda loaded with the packaged map. |

## Files and Phase 6C

- Chapter rules and completion use `src/chapters/rewards.ts`, `definition.ts`, `minimartMystery.ts` and `completion.ts`. IndexedDB and the last retrieved multiplayer profile use `src/state/guardianStorage.ts`.
- The profile and rewards UI use `src/components/GuardianProgress.tsx` and `guardianProgress.css`. Existing entry points changed in `src/App.tsx`, `ChapterSolo.tsx`, `ChapterEntry.tsx`, `ChapterCompletion.tsx`, `GameHUD.tsx`, `QuickMenu.tsx` and `MultiplayerLobby.tsx`.
- The private protocol uses `src/multiplayer/client.ts`, `protocol.ts` and `state.ts`. The server writes through `infra/multiplayer/src/progression.ts`, `service.ts` and `classroomService.ts`. The storage model, local adapter and grants are in `model.ts`, `memory.ts` and `stack.ts`.
- Automated tests use `infra/multiplayer/test/progression.test.ts` and `cooperation.test.ts`. Browser coverage uses the `browser.ts`, `soloBrowser.ts`, `gameplay.ts` and `telemetry.ts` files under `infra/multiplayer/load`. The project README links to this guide.

Phase 6C can read chapter completion counts for access rules and use the transaction model’s purchase variant for cosmetic spending. A purchase will need its own stable ID and an atomic balance and ownership check.
