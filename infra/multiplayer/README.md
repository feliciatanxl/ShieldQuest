# ShieldQuest multiplayer lobby

Phase 4C connects two players in a private room at The Mysterious House. Starting a room opens the multiplayer session screen for both players. Level 1 gameplay is available through Play Solo while shared state is in development.

Story chapters use the same service. **Menu → Story Chapters → Chapter 1** offers rooms for two to four players. The host chooses the team difficulty and can start after everyone marks themselves ready. Starting loads Sunshine Minimart and begins a shared opening once every scene is ready.

## Local development

Use the Node.js 22 version pinned in the root `.nvmrc` and npm. From the repository root, install the frontend and backend dependencies. The backend has its own lockfile.

```powershell
npm ci
npm ci --prefix infra/multiplayer
npm run typecheck --prefix infra/multiplayer
npm test --prefix infra/multiplayer
npm run local --prefix infra/multiplayer
```

In a second terminal, point Vite at the explicit loopback WebSocket server.

```powershell
$env:VITE_SHIELDQUEST_LOBBY_URL = 'ws://127.0.0.1:8787'
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Use two browser profiles or private windows at http://127.0.0.1:5173. Continue or create a character, visit the house entrance, create a room on one profile, then join with its code on the other. The UI identifies the local server. This setup uses real WebSocket connections and the same lobby service as Lambda, with process-local persistence. Restarting the local server clears its rooms. Omit the endpoint variable for a solo-only build. The app never falls back to local mode after a production connection fails.

For a chapter room, use **Create Room** in one profile and **Join Room** with its code in two to four total profiles or tabs. Mark each player **Ready**, then select **Start Session** on the host. Use **Continue** for each line of the opening. After the briefing, investigate with keyboard or touch. Press **E** or tap prompts to interact with records, witnesses or the shop doorway. Open **Team** for teammate locations, **Notebook** for the shared case and **Team Activity** for SHIELD and the shared boards. Refresh a tab and select **Continue → Menu → Story Chapters → Chapter 1 → Resume Room** in that same tab. Use nicknames for testing.

The Phase 5C clarification fixture remains available for isolated regression checks. Leave `LOCAL_CHAPTER_FIXTURE` unset when playing the complete chapter. To run the isolated fixture, set it in the PowerShell terminal that starts the WebSocket service.

```powershell
$env:LOCAL_CHAPTER_FIXTURE = 'clarification'
npm run local --prefix infra/multiplayer
```

Choose `clarification-overtime` to begin investigation with a clock snapshot just past the selected time limit in Normal or Challenge mode. The fixtures still require the normal evidence, witnesses, positions and team cutscene acknowledgements. The flag is read by the loopback entry point only. Clear it with `Remove-Item Env:LOCAL_CHAPTER_FIXTURE` and restart the local service for a normal run.

For chapter recovery tests, set `$env:CHAPTER_RECOVERY_SECONDS = '15'` before starting the local lobby. The default is 60 seconds, with an allowed range of 15–300 whole seconds. The CDK equivalent is `-c chapterRecoverySeconds=60`. Each newly started chapter stores its window. House lobbies retain their existing recovery policy.

## AWS deployment

Use the [AWS staging runbook](STAGING-RUNBOOK.md) for the Singapore target, environment-specific stacks, Amplify, credentials, deployment approval and teardown. The [staging verification report](STAGING-VERIFICATION.md) contains the Phase 7A workload, cost model and pending cloud/device checks. Staging retains its deletion-protected DynamoDB table during stack removal.

## Protocol and authentication

- The Gateway connect route checks the exact browser `Origin` and throttles IP buckets. Origin is a browser control. The socket becomes an application session only after `HELLO` or a successful `RESUME`.
- `HELLO` returns a server-issued public player ID and a private, random 256-bit resume token over the WebSocket. The backend stores the token hash. The client keeps the credential in memory and tab-scoped session storage for reconnects. It travels in a message body over WSS and stays out of URLs, logs, room snapshots, and game saves. The credential expires after three hours. Closing the tab normally clears its copy. JavaScript running in the same origin can read session storage, so the hosting origin must remain trusted.
- Every action resolves the API Gateway connection ID to a current session and, for room actions, matches it to a room member. Resume validates the private token and replaces the binding. An old socket can no longer act on that session. The room code admits an authenticated guest to an available slot. Host operations require the bound host identity.
- The room key reserves a cryptographically random six-character code. A separate UUID identifies each room instance. A DynamoDB transaction atomically checks the relevant revisions and changes membership. The last 48 successful mutation identifiers per session make network retries idempotent within that window. Short heartbeats update presence and return a current snapshot to recover missed pushes. The separate public version changes for room membership, readiness, presence and status.
- A missing heartbeat marks presence stale after 45 seconds. A disconnect notification can mark it immediately. The default seat retention is 60 seconds. Active chapters can use the configured recovery window, and house rooms retain their existing policy. Readiness belongs to the current connection. An active peer's heartbeats process expired seats and closed rooms. If nobody is online, the application expiry and eventual TTL cleanup handle abandoned rooms. A waiting room expires after 30 idle minutes and has a two-hour maximum lifetime.
- DynamoDB stores room rows (`R#`) with up to four chapter players or two house players, session rows (`S#`), connection bindings (`C#`), and IP/message throttle rows (`RATE#`). AWS manages table encryption. Lambda has table/key-scoped access and sends callbacks only through the lobby stage. CloudWatch retains logs for 14 days.

Multiplayer uses the chapter protocol and its own session records. Local escape-room inventory lives in the browser save.

### Phase 5A chapter entry

The room item owns the run ID, content revision, notebook, objectives, selected difficulty, clock and private participant seats. Starting writes the room transition and the host's request receipt in one conditional transaction. The server projects shared state into versioned room events. The authority derives the seat for `GET_CHAPTER_ENTRY` from the current socket and returns that participant's spawn, inventory, assignments and assessment state in the direct reply. Phase 5C starts with empty inventories, assignments and assessment records.

Each browser sends `CHAPTER_SCENE_READY` after Phaser creates the assigned scene. The server validates the run ID, scene, content revision and observed room version. Acknowledgements from different seats can use the same observed version. They merge against the latest room revision, and the team stages once all admitted seats are online and ready. Repeat requests use the existing receipt logic. Snapshots with an older version are ignored, and heartbeats or a resumed connection recover missed broadcasts.

Readiness belongs to the current socket. A resumed browser receives its original run and acknowledges its current scene again. During loading, a failed scene can be retried from the entry screen. The initial barrier expires after 90 seconds, checked on the next room action. It keeps connected players who already confirmed and closes the run if none remain. An explicit departure removes the seat from the barrier. The original lobby presence and idle expiry still apply, with running chapter rooms surviving the host's departure while other seats remain. Re-entry requires the tab's resume credential and a valid seat. Local rooms are in memory and disappear when the local server stops.

### Phase 5B shared world

Phase 5B provides the movement layer. The player keeps the Phaser controller, collision handling, avatar and camera. Passive actors display teammates in the same scene. The room receives peer poses across both scenes so the Team panel stays current. Players travel independently through the existing shop doorway while the investigation is playable.

`CHAPTER_MOVE` sends `runId`, per-socket `sequence`, `location`, world-tile `x` and `y`, `facing`, `moving` and an optional `door` (`enter` or `exit`), plus the versioned request envelope. The server resolves identity from the authenticated socket. On acceptance, `CHAPTER_MOTION` sends the pose, player ID and increasing per-player order to connected peers. A doorway result also goes to its sender. A rejected sample gets an authoritative correction or a protocol error. Entry and heartbeat replies carry the latest world poses to recover missed packets. A resumed seat that has no saved motion uses its assigned minimart spawn.

The client coalesces changed positions and sends at most once per 100 ms, including a final stop. Local input renders immediately. Other clients buffer up to 12 poses, interpolate on their render clock with a 150 ms delay, and ignore duplicate or older orders. They hold the latest position and idle when the buffer runs out, and reset it across scenes or after a 650 ms gap. Roster presence controls the disconnected indication and removal of the remote actor.

The server uses its own elapsed time to enforce the existing sprint speed of 5.25 world tiles per second, a 1.6-tile burst budget and a minimum 55 ms between accepted samples on one socket. It checks bounds and uses the map and prop collision rectangles shared with Phaser to sweep the player footprint across the movement segment, with two short orthogonal segments allowed for wall sliding. This reconstructs plausible paths from sparse endpoints. It can correct a legitimate local move if multiple turns between samples cannot be reconstructed. A doorway request must end within the interaction radius of the matching door. The authority chooses a walkable spawn in the destination.

### Infrastructure notes

The existing DynamoDB table stores one expiring movement item per run and player (`M#<runId>#<playerId>`). Each accepted sample uses a conditional transaction that verifies the session and room revisions and saves the player's latest pose. The room, notebook, objectives and assessments are outside that write. The movement item expires ten minutes after the room's two-hour maximum lifetime. Permissions include the movement prefix and the Lambda bundle includes the existing neighbourhood map. Both the local and Lambda adapters use the same movement authority. Local room and motion records live in memory and clear when the local server stops.

The CDK stack directs `CHAPTER_MOVE` to the existing message Lambda with its own 500 requests per second route limit and burst setting. The 30 requests per second default route setting stays in place for control traffic. These values are starting points for AWS testing. The connect gate still admits 20 connections per source IP per minute, so a class behind one NAT can require staggered sign-in and reconnects. CloudWatch log ingestion, WebSocket connection minutes and messages, Lambda duration, DynamoDB strong reads and transactions all affect cost. The stack synthesizes locally and the packaged handler loads its map. AWS deployment and live AWS validation are outside this phase. [API Gateway stage route settings](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-apigatewayv2-stage-routesettings.html)

Ten four-player rooms at continuous 10 Hz would submit about 400 movement requests per second and receive up to 1,200 peer deliveries per second, with extra acknowledgements for doorway travel and rejections. At roughly 240 and 325 bytes per message, that gives about 96 kB/s inbound and 390 kB/s outbound before transport overhead. That is up to 400 movement-item transactions per second, each with one write and two revision checks after four strongly consistent reads, before retries. A 40-player idle class sends roughly 2.7 heartbeats per second plus responses. Shared room revision checks can contend with readiness, presence and other durable writes. A staging load test needs to measure retry rates, throttling, cold starts and end-to-end latency before drawing classroom capacity conclusions.

### Local browser measurements

Separate Chrome windows connected to the same loopback WebSocket service. Players alternated direction together and finished at rest. Rates include pauses, input dispatch and the final stop. Message sizes count JSON bytes, excluding WebSocket framing. Latency measures sender-to-peer frame arrival as observed by the browser harness, before the 150 ms interpolation delay. Rendering and touch input in the headless four-window run produced longer sampling gaps and an outlier. These short runs describe the local test conditions.

| Scenario | Seconds | Inbound moves/s | Peer deliveries/s | Inbound bytes avg/max | Outbound bytes avg/max | Arrival ms median/max |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Two active players | 4.46 | 13.4 | 13.4 | 238/239 | 323/324 | 25/100 |
| Three active players | 4.25 | 20.7 | 41.4 | 238/240 | 324/326 | 14/72 |
| Three active across both scenes | 4.17 | 20.9 | 41.7 | 239/246 | 325/332 | 3/92 |
| Four active, including a 375 px touch client | 8.82 | 8.6 | 25.8 | 235/240 | 321/326 | 3/359 |

The active windows accepted all 311 observed requests. Each wrote one local in-memory movement record with zero durable room writes from movement. The regular presence heartbeats can still update the room. The desktop peers advanced through all four animation frames and settled into idle. Splitting the scene removed and restored the correct peer actors while deliveries continued across the same room.

An idle 16-second window saw zero movement messages and six regular heartbeats across four clients. After refreshing while moving outdoors, the same participant and run resumed at the last accepted neighbourhood pose and returned to the minimart without creating a duplicate actor. In a separate two-client measurement, the scene became controllable 1.13 seconds after selecting **Resume Room**. The 1.46-second window contained one stationary movement sample (243 bytes) and one peer delivery (330 bytes), about 0.69 messages/s in each direction. The entry reply with the current world positions was 1,830 bytes. The mobile client completed both doorway transitions by touch and its expanded Team panel reflected the desktop player's location.

The frontend production build, backend TypeScript check and all 40 automated tests passed. The browser regression completed the solo opening, checked the legacy save and moved in the neighbourhood. The separate house room passed create, join, ready, start and leave over local WebSockets.

### Phase 5B files

| Area | Added | Updated |
| --- | --- | --- |
| Protocol and client | `src/multiplayer/movement.ts`, `interpolation.ts` | `src/multiplayer/protocol.ts`, `client.ts`, `state.ts`, `chapterContract.ts` |
| Chapter UI | `src/components/ChapterWorld.tsx` | `src/components/ChapterEntry.tsx`, `MultiplayerLobby.tsx`, `src/styles/game.css` |
| Phaser and map geometry | `src/game/entities/RemotePlayers.ts`, `src/game/mapData.ts` | `src/game/entities/Actor.ts`, `src/game/scenes/ExplorationScene.ts`, `src/game/events.ts`, `isometric.ts`, `locations.ts`, `maps.ts`, `minimart.ts`, `minimartLayout.ts`, `world.ts` |
| Service and verification | `infra/multiplayer/src/chapterMovement.ts`, `worldGeometry.ts`, `infra/multiplayer/test/movement.test.ts` | `infra/multiplayer/src/model.ts`, `service.ts`, `stack.ts`, `infra/multiplayer/test/lobby.test.ts` |
| Setup and measurements | | Root and multiplayer READMEs |

The origin check and connection/message throttles remain in place. Clients should use the approved HTTPS origin and WSS, and assessment-capable school deployments should review retention, rate limits, and operational monitoring. Chapter payloads omit solution keys. The solo frontend bundle still contains its own scenario content and answers, so production assessment design must account for what a client can inspect.

### Phase 5C shared story and investigation

This section describes the Phase 5C verification baseline. Phase 5E.1 below documents the current recovery timers and role policy.

- **Lifecycle.** The room moves from `loading` to `opening`, then to `investigation`. The ordinary run reaches `shield-checkpoint` once the team reviews four core records and captures the required Jun and shopkeeper statements. The local fixture can enter `mid-story` and return the team to the checkpoint afterwards. Optional records and interviews remain available at the checkpoint.
- **Cues.** The server groups the existing animation actions between manual cues and publishes the playback ID, cue index and earliest acknowledgement time. Phaser plays those effects locally. `CUTSCENE_READY` is scoped to a specific cue and counts each authenticated participant once. Story and objective events are applied through the existing chapter reducer. Movement is locked on the client and the server during both mandatory cinematics.
- **Replay and disconnects.** Each browser reports its own previously viewed cutscene revisions during scene readiness. These replay markers come from local storage and are self-attested. A playback offers `CUTSCENE_SKIP_VOTE` only if all its starting participants reported that revision. The current active participants must vote unanimously. A returning seat recovers its recorded acknowledgements for the current cue. After an observed disconnect or a scene that fails to reload, a seat can block cues for 25 seconds. A lost transport without a disconnect notification first needs heartbeat expiry. The next request or heartbeat applies the active-seat change. The existing room re-entry grace still applies.
- **Cross-scene clarification.** Players in the minimart see Jun and the shopkeeper through the Phaser stage. Players outside see the identical cue and contribute to readiness from their own scene. Local panels close when the story starts. Cinematic camera changes are temporary and player positions stay in their existing scenes.
- **Clock.** The server starts Relaxed (elapsed time), Normal (15 minutes) or Challenge (10 minutes) after the final briefing cue. The room stores accumulated gameplay and the start of the current interval. It pauses during mandatory shared cinematics and resumes afterwards. Local notebook and witness panels leave the clock running. The display maps the latest server timestamp to the browser’s monotonic clock and redraws locally. Presence heartbeats and reconnect snapshots correct drift and packet-delay error. Expiry switches the display to overtime and play continues.
- **Investigation.** `CHAPTER_DISCOVER` supplies an evidence ID. `CHAPTER_INTERVIEW` supplies a witness ID and question ID. The service resolves the sender, checks the playable run and last accepted pose against the actual hotspot, and invokes the same rules for prerequisites, statements and milestones as solo. A conditional transaction checks the pose revision and commits the room and request receipt together. Retried transactions use the latest state. Duplicate observations keep their original contributor.
- **Public notebook.** Room snapshots project the observed record and statement IDs, first contributor labels, objective completion, story events and clock. The shared notebook draws only the collected descriptions, witness statements, timeline observations and unresolved questions. Timeline editing, answer keys and private SHIELD assessments are outside this projection. The browser still ships the solo chapter’s scenario and answer data, which can be inspected.
- **Recovery.** Resume rebinds the authenticated seat and reloads the current scene, pose, notebook, objectives, clock and current cue. A witness question already accepted is in the notebook. An open local conversation or notebook panel closes on reload. The replaced socket loses authorisation.

### Phase 5C checkpoint and SHIELD dependencies

The solo chain begins with **Sort the case notes** (S) after the core records, then **Pause with Jun** (H). That unlocks Jun’s pressure statement. **Trace the pressure** (I) requires the statement and completed witness objectives. I is the gate for Jun’s clarification. Later, the timeline unlocks **Map the ripples** (E), which precedes **Guide Jun’s next step** (L). L gates the board, and the reviewed finding gates the private report (D). The Phase 5C baseline stopped before I. The loopback clarification fixture lifts only the I gate on that one cinematic.

Phase 5D implements the activities and private assessments described below. A normal room reaches clarification through the required cooperative activity and the team’s private participation window.

For school deployment, retain the existing origin, per-socket and IP limits. A shared NAT can exhaust the 20-connections-per-minute gate at the start of a class or after a network outage. Use staggered joins during testing. In Phase 5E or 7, consider authenticated, short-lived school or class access grants with dedicated admission quotas and a shared abuse ceiling. Test concurrent rejoins and preserve throttling for unauthenticated traffic.

### Phase 5C local measurements

Separate Chrome profiles used real WebSockets. Counts cover short, manually paced browser scenarios. Sizes are UTF-8 JSON payloads before WebSocket framing. Investigation updates in this table count unsolicited peer deliveries that added an observation on the receiving browser.

| Scenario | Evidence requests | Accepted evidence replies | Cue acknowledgements | Peer observation deliveries | Resume entry |
| --- | --- | --- | --- | --- | --- |
| Two players, regular opening | 1 at 150 B | 1 at 1,950 B | 14 at 205–206 B | 2 at 1,899–2,066 B | 2,279 B opening; 2,689 B after interviewing |
| Three players, unanimous replay skip | 6 at 150–160 B | 5 at 2,262–2,691 B | 3 skip votes at 206 B each | 18 at 2,211–3,361 B | |
| Four players, touch client and local clarification/overtime fixture | 5 at 150–160 B | 5 at 2,582–3,338 B | 36 at 205–207 B | 27 at 2,531–3,670 B | 3,308 B overtime; 4,307 B mid-story |

The public investigation projection measured 403 B in the two-player case, 1,388 B at the normal checkpoint, and 1,363 B after the fixture clarification. The three-player and four-player collection windows measured 9.50 and 13.01 seconds, with nine observed progression versions each. That is about 1.9 and 2.1 peer observation deliveries per second during those windows. The three-player run deliberately tested checkout before discovering the stock ledger and received a prerequisite rejection.

The instrumented local store recorded three committed room puts in a simultaneous stock-ledger, duplicate-ledger and empty-display batch, with two progression versions. Each newly identified accepted control request uses one room put plus session receipt and binding puts, and scene actions conditionally check the pose. The duplicate observation with a fresh request ID refreshed presence and preserved the original contribution. Repeating the same request ID uses its receipt. Chapter movement still writes only its movement item. The measurements describe the local service and DynamoDB transaction shape. AWS deployment and classroom-scale performance remain unverified.

The local browser checks covered reconnects during the opening, investigation, a witness interview, clarification and overtime. They also exercised simultaneous contributions across two locations, two concurrent rooms, and a 375 px touch client. The normal three-player run reached the SHIELD checkpoint. The separate four-player fixture completed clarification while a teammate remained outdoors. The live house WebSocket flow passed, and solo browser tests saved and reopened a 7/7 evidence assessment and resumed movement in the original neighbourhood. Both TypeScript checks, 45 automated tests, the production build and local CDK synthesis passed.

### Phase 5C files

| Area | Added | Updated |
| --- | --- | --- |
| Server | `infra/multiplayer/src/chapterStory.ts` | `chapterSession.ts`, `model.ts`, `service.ts`, `worldGeometry.ts`, `local.ts` in the same directory |
| Shared contracts and rules | | `src/multiplayer/chapterContract.ts`, `client.ts`, `protocol.ts`, `state.ts`; `src/chapters/cutscene.ts`, `progress.ts` |
| Story and investigation UI | `src/components/SharedChapterCutscene.tsx`, `SharedChapterInvestigation.tsx` | `ChapterEntry.tsx`, `ChapterWorld.tsx`, `MultiplayerLobby.tsx`, `CutsceneCue.tsx`, `InvestigationNotebook.tsx`, `InvestigationPanels.tsx`; `src/styles/game.css` |
| Phaser | | `src/game/events.ts`, `src/game/scenes/ExplorationScene.ts` |
| Verification and setup | `infra/multiplayer/test/sharedStory.test.ts` | `cutscene.test.ts`, `lobby.test.ts`, `movement.test.ts` in the same directory and both READMEs |

### Phase 5 SHIELD collaboration plan

| Activity | Solo | Two players | Three players | Four players |
| --- | --- | --- | --- | --- |
| S · Evidence sort | Examine and sort the visible notes. | Split firsthand and record clues. | Assign observations, records, and distracting claims. | Split observations, records, rumours, and assumptions. |
| H · Pause with Jun | Hear Jun and choose an immediate response. | One hears Jun and one checks the situation. | Add a player to compare the claim with the notebook. | Add a player to propose a private reporting option. |
| I · Trace the pressure | Compare Jun's full account. | Split firsthand observation and friends' account. | Split source, tactic, and requested action. | Add a player to corroborate the timeline independently. |
| E · Ripple Puzzle | Access decisions and both consequence banks. | Split decisions and one bank from the other bank. | Assign decisions, immediate effects, and later effects. | Split one bank across two players while retaining all three roles. |
| L · Guide Jun | Access all conversation fragments. | Split the opening from the alternatives and next actions. | Assign one group of fragments per person. | Add a player who checks the assembled reply for safety and tone. |
| D · Investigation report | Review the board, timeline, and reporting choices. | Split verification and reporting options. | Assign evidence, chronology, and reporting. | Split reporting into channel and safe follow-up. |

The chapter contracts distinguish versioned team placements and completion from private individual submissions and reconnect state. Phase 5 can use the stable slot and card IDs to issue assignments, redistribute them after disconnects, and validate placements on the authority. After team discussion, each participant should submit a private response or short confirmation for their own record. The service derives the recipient from the authenticated session and returns only that person's results. Team completion does not award individual mastery.

## Phase 5D cooperative chapter walkthrough

1. **Start the investigation.** Create a normal room with the fixture unset. Choose Relaxed, Normal or Challenge, then advance the shared opening. Split up to find the stock ledger, display, checkout log and incident note. Discovering the ledger makes the checkout log available to the team. Discovering the display unlocks the incident note.
2. **S · Spot the Risk.** Open **Team Activity**, discuss the discovered sources and complete **My Assessment** privately. Every valid first response counts toward participation. Mastery requires six correct classifications, all four core sources and at most one false alarm.
3. **H · Hold Before Acting.** Speak to Jun in the minimart to start the shared encounter. Everyone selects a private response. The story always has Jun pause, verify the facts and stay by the shelves. Mastery requires the choice to pause and check the facts. The room advances after participation regardless of the choices.
4. **I · Identify the Influence.** Ask Jun what he saw, heard and why he felt pressured. Ask the shopkeeper about the stock check. Compare each player’s assigned excerpts and use **Share** to add them to the team’s clue list. Submit the three private choices about source, tactic and requested action. Mastery requires all three. The participation window then unlocks Jun’s clarification. Players outside the minimart receive the same dialogue over their current scene.
5. **Reconstruct the timeline.** Review the recorded times. Each player gets a hand of event cards. Place or move your cards, then choose **Review Team Board**. The server checks the existing accepted order and records the first team review.
6. **E · Evaluate Consequences.** Submit a private response for the six links first. Mastery requires at least four correct links, with one-use restrictions within each consequence bank. Then compare the assigned decision and consequence cards, build the three complete chains and review the board together. Chain order can vary.
7. **L · Lead the Right Choice.** Return to Jun to start the encounter. After the private response window, share the assigned context and build a respectful opening, a constructive alternative and a safe next action. Individual mastery requires all three.
8. **Review the evidence board.** Select the supporting sources, link their corroborating observations and sort the conclusions. Use the validated timeline and shared notebook. The pin is unaccounted for, and the available evidence leaves its disappearance unexplained.
9. **D · Defend Your Community.** Complete the private reporting responses, share the assigned review prompts, and assemble one report that preserves uncertainty, uses a private channel and recommends a safe follow-up. Mastery requires all three criteria. **File Team Report** records the validated sources and timeline and stops the clock at the ending-ready checkpoint.

Choose **Results** inside **Team Activity** to review your own assessment and start private practice. The current run keeps up to five practice attempts per activity. Every practice attempt preserves the first response and score.

### Assignments and recovery

Assignments are computed from the server’s participant roster and rotated between activities. Timeline hands split the five cards 3/2, 2/2/1 or 2/1/1/1. Four witness excerpts divide 2/2, 2/1/1 or one apiece. Ripple divides decisions and immediate consequences from long-term consequences for two players, gives each bank a separate owner for three, and distributes cards within all three banks for four. Conversation and reporting distribute individual fragments and four supporting context or review prompts, giving each of four participants a distinct contribution even though the completed draft has three fields.

Reconnect with the same tab’s credential. The initial entry carries the saved scene, position and current hand. The board and timer come from the latest public room view. A direct private reply restores the participant’s saved attempts and assignments. Unsubmitted form choices are local to the open form. The current recovery, host succession and handoff policies are described under Phase 5E.1 below.

Each private submission window closes when the eligible roster has submitted or the three-minute window expires with at least one valid first response. An entirely unattended window can progress after its first valid submission. A missed window leaves no assessment result for that participant. The phase advance depends on participation or correct shared board construction, while mastery depends on the individual’s scored answers. For Ripple, conversation and reporting, the shared board opens after the first-response window closes.

### State, protocol and assessment integrity

The chapter authority derives the challenge from the existing story prerequisites. It reuses the Chapter 1 grading rules, timeline and evidence reducers, and the one-use card swap helper. A room stores the current activity, ownership, shared placements, board revision, participation, completion and report. Seats hold private first responses, scores, practice and submission timestamps, keyed by run, chapter, participant, competency and assessment revision. The public room projection includes placed cards, deliberately shared excerpts and participation counts. Direct `GET_CHAPTER_PRIVATE` and action replies include only the current authenticated seat’s private information.

`TEAM_CHALLENGE_PLACE` includes the card, target slot, expected target card and expected source slot. The server checks both writes within the same revision-conditional transaction. Disjoint card moves can merge after a retry. Simultaneous writes to the same slot receive a conflict and the latest board view. `TEAM_BOARD_EDIT` and `TEAM_CHALLENGE_REVIEW` require the current board revision. `TEAM_START_ENCOUNTER` verifies a recent authoritative pose near Jun. `TEAM_SHARE_CLUE` checks assignment ownership. `INDIVIDUAL_ASSESSMENT_SUBMIT` checks the assessment revision and attempt number. The request receipt protects retries, and the first-attempt record independently prevents replacement by a different request ID.

Score and feedback for a participant’s first response appear after the shared response window closes. The existing solo bundle contains the question definitions and answer keys. Server scoring and private transport protect the authoritative record and peer privacy. For controlled classroom assessment, ship the solo answer-bearing content separately or restrict it to a distinct deployment, serve only authorised assessment prompts, and verify content isolation in the production build.

Phase 5E should add facilitator-managed seat recovery, explicit role handoff, reliable admission for a class behind a shared NAT, load testing and observability. The current service still uses the existing WebSocket, Lambda and DynamoDB stack. Chapter position writes stay on their own motion items. AWS deployment requires approval.

### Phase 5D local verification and measurements

The instrumented in-memory adapter counted committed room puts through the same conditional transaction path that backs the DynamoDB adapter. The table covers the scoped action batches in the automated chapter runs.

| Batch | Two players | Three players | Four players |
| --- | ---: | ---: | ---: |
| S first responses and one practice | 3 | 4 | 5 |
| H encounter and first responses | 3 | 4 | 5 |
| I hand reads, four clue shares and first responses | 8 | 10 | 12 |
| Timeline contention and placement exercise | 8 | 8 | 8 |
| Ripple placements and one successful review, after first responses | 10 | 10 | 10 |
| L encounter, first responses, hand reads, shares, placements and review | 13 | 15 | 17 |
| Evidence board edits, one rejected draft review and one successful review | 11 | 11 | 11 |
| D first responses, hand reads, shares, placements and concurrent filing | 12 | 14 | 16 |

These counts exclude background heartbeats and scene entry. An accepted control action can also write a session receipt and connection binding. Conflict and duplicate-receipt paths preserve the accepted room state.

The live browser runs used separate Chrome profiles and real local WebSockets with the clarification fixture disabled. The table counts UTF-8 JSON without WebSocket overhead. Public updates are unsolicited room messages during shared boards. Assessment replies are private responses to submitted attempts.

| Connected players | Card placement request | Public board update | Private assessment reply | Resume entry reply |
| --- | ---: | ---: | ---: | ---: |
| Two | 21 at 270–297 B | 43 at 3,849–5,954 B | 13 at 3,279–10,099 B | 3,630 B after a first response |
| Three | 21 at 270–297 B | 85 at 4,200–6,339 B | 19 at 3,626–10,122 B | |
| Four | 22 at 270–297 B | 138 at 4,532–6,731 B | 25 at 3,973–10,400 B | 7,644 B during timeline reconstruction |

All three browser configurations completed the normal chapter. Simultaneous placements exercised board conflicts, and the concurrent rooms received their own run’s updates. The two-player refresh restored an already submitted assessment while its result was withheld. In the four-player room, a 375 px touch client used the joystick, played cards, heard Jun’s clarification outdoors and recovered the same private hand after refresh. The four participants sent 13, 9, 11 and 10 placement, board edit or clue-sharing actions. They filed their report at 600,331 ms of gameplay after the natural Challenge clock reached overtime.

The solo browser regression completed a 7/7 assessment, restored the history after reload and resumed movement in the original neighbourhood. The separate house lobby passed create, join, ready, start, isolation and leave over live WebSockets. Both TypeScript checks, 52 automated tests, the production build and CDK synthesis passed locally.

The existing 60-message-per-minute per-socket control throttle remains active. Rapid automated input exercised it, so the full browser walkthrough paced its controls. Valid throttled requests return their request ID so clients can clear the pending action and retry. Production concurrency, network performance and costs still need an AWS staging load test.

### Phase 5D files

| Area | Added | Updated |
| --- | --- | --- |
| Chapter authority | `infra/multiplayer/src/cooperation.ts` | `chapterSession.ts`, `chapterStory.ts`, `model.ts`, `service.ts` in the same directory |
| Protocol and client | `src/multiplayer/cooperation.ts` | `chapterContract.ts`, `protocol.ts`, `client.ts` in the same directory |
| Player and team UI | `src/components/CooperativeActivities.tsx` | `ChapterEntry.tsx`, `SharedChapterInvestigation.tsx`, `InvestigationNotebook.tsx`, `MultiplayerLobby.tsx` in the same directory and `src/styles/game.css` |
| Verification and setup | `infra/multiplayer/test/cooperation.test.ts` | Root and multiplayer READMEs |

## Phase 5E.1 chapter recovery and role handoff

### Temporary interruption

1. A socket close starts the chapter’s recovery window. A silent connection is marked interrupted after 45 seconds without a control heartbeat. In-room peers can see the interruption in **Team**.
2. The browser retries with jittered backoff. Coming online or returning to the visible tab prompts a reconnect or a heartbeat. The resume credential atomically binds the original seat to the replacement socket.
3. The browser restores the participant’s saved scene and last accepted pose, builds the scene, and acknowledges readiness. The server returns the current board, hand, clock, current cue and private assessment history. Reopening a form starts a fresh draft. If the running tab lost a reply to an already sent chapter action, it resends the original request ID after readiness. The server receipt keeps an accepted action from being applied twice.
4. The roster, activity and cinematic count the interrupted seat through the same configured window. Loading on a replacement socket uses the original deadline. Reconnecting repeatedly without completing scene readiness cannot restart that deadline. A cinematic keeps its existing cue acknowledgements. The existing assessment submission deadline and the authoritative gameplay clock still apply.
5. After the window passes, a disconnected seat expires on the next room action or heartbeat. A resume after expiry shows that the seat is no longer available. A transport that reconnects but fails to load its scene can lose held roles after the deadline and still retry loading from its current connection.

### Handoff and host succession

The current host can expand **Team**, select **Release Roles** on an interrupted seat, and confirm. The server verifies the bound ready host, room, run and unavailable target. This deliberately releases the seat from the current quorum and makes its outstanding components assignable before the window ends. It leaves the seat eligible to reconnect during its original window. Teams without an available host can let the window expire or use **Recover Idle Roles** after three minutes without an activity contribution.

The server transaction moves ownership of outstanding components to available seats and increments the assignment revision. Already shared clues stay attributed to their contributor. Accepted placements stay in their original slots. Cards already on a board can receive a new owner because the team may still need to move them. Reconnecting participants get the current hand; the authority rejects a move using old ownership. The next activity can assign them a new role normally. Discovered evidence, accepted board changes and private assessment records stay with their original run and seat. Missing responses remain missing.

An active chapter continues after the original host leaves or expires. The earliest joined connected seat becomes host. If everyone remaining is temporarily offline, the earliest joined remaining seat carries the role. A returning original host receives the role shown by the server. Host permissions cover room administration only and confer no access to private attempts. The server closes a chapter when its final seat leaves or expires, or when the room reaches its existing expiry.

The current room item keeps the latest 32 host release actions and 32 redistribution batches with timestamps, activity and opaque seat IDs. These fields are separate from normal room broadcasts and contain no assessment responses. Phase 5E.2 can authorize the same release transition through a classroom-scoped facilitator identity after matching the facilitator’s class and room. It should expose only necessary audit summaries and leave scoring and answer access out of the operational permission.

### Phase 5E.1 verification

The local browser runs used separate Chrome profiles, real WebSockets, the normal Chapter 1 story and a 15-second recovery window. The harness exercised admission, cutscene inputs, reconnect feedback and room administration through the UI. It also drove gameplay actions through each authenticated browser’s WebSocket. The clarification fixture was disabled.

| Room | Recovery checks | Outcome |
| --- | --- | --- |
| Two players, 840 px and 320 px | Host connection interrupted during the opening, private assessment reply lost and replayed using the original request ID, and timeline reconnect | Both filed the report |
| Three players, 900 px, 760 px and 480 px | Host reconnected during opening, exploration, witness questions, timeline and Ripple, then explicitly left during report preparation | The next connected seat became host and both remaining players filed the report |
| Four players, 900 px, 820 px, 760 px and 375 px | Host released the interrupted touch player’s timeline roles. The player returned with the latest hand and original assessment history. The host recovered during Ripple and conversation, and the touch client refreshed during report preparation. | The placed timeline card survived handoff, and all four filed the report |

An earlier four-player run filed the report and exposed a transient WebGL resize error. Canvas teardown now starts before DOM removal, and the framebuffer keeps positive dimensions if its container collapses. The four-player rerun exercised a 600 ms canvas collapse and finished with no runtime exceptions. The solo browser run completed its opening and stock ledger inspection while preserving the original save. Live house clients created a room, joined, readied, started and left. The house server rejected chapter role release. Both TypeScript checks, all 55 automated tests, the production build and local CDK synthesis passed. The generated Lambda configuration contained the tested non-default recovery setting. Live AWS behavior and classroom-scale conditions remain outside this verification.

### Phase 5E.1 files

| Area | Paths |
| --- | --- |
| Server policy | `infra/multiplayer/src/recovery.ts`, `chapterSession.ts`, `chapterStory.ts`, `cooperation.ts`, `model.ts`, `service.ts` |
| Configuration | `infra/multiplayer/src/handlers.ts`, `local.ts`, `stack.ts` |
| Browser and wire | `src/multiplayer/client.ts`, `chapterContract.ts`, `protocol.ts`, `src/components/ChapterEntry.tsx`, `GameCanvas.tsx`, `src/game/main.ts`, `src/styles/game.css` |
| Verification | `infra/multiplayer/test/cooperation.test.ts`, `sharedStory.test.ts`, multiplayer guide |

## Phase 5E.2 classroom admission and facilitator controls

The existing service had origin-checked WebSockets, anonymous player sessions, a 20-per-IP upgrade gate, transactional room membership and separate movement writes. The browser held room credentials in tab storage. Neither the browser nor the server had facilitator identity or a classroom scope. Classroom admission now runs during the WebSocket upgrade and binds subsequent lobby authentication to one classroom seat. The classroom service reuses the existing start, movement, story, assessment, recovery and role redistribution paths.

### Data and permissions

| Record | Contents and purpose |
| --- | --- |
| `CL#<id>` | Random classroom ID and eight-character code, facilitator ID, display name, chapter and content revision, difficulty, seat and team caps, admission duration, lifecycle timestamps, team room references, admitted count, completed team numbers and optimistic revision |
| `CC#<code>` | Code lookup and expiry. Codes identify classrooms for admission and grant no operational permissions |
| `CG#<connection>` | Upgrade bound to a hashed seat derivation, classroom ID, purpose and two-minute authentication window. A consumed marker preserves the socket’s restricted scope |
| `F#<hash>` | Credential digest key, opaque facilitator ID, expiry or revocation, authorised classroom references and classroom-creation request receipts |
| Existing `R#`, `S#`, `C#`, `M#` | Authoritative room, session, connection and movement records. Classroom rooms and sessions also have a classroom scope. Only the student’s authenticated session can request its private chapter and assessments |

An organiser issues each facilitator an individual, high-entropy credential through an AWS-authorised operator. The dashboard keeps it in memory and the service checks its expiry, revocation and classroom scope on every request. New classrooms are scoped to their creator. The operator can issue an additional credential scoped to existing classroom IDs. The local adapter alone can seed development credentials. The API Gateway Lambda has no development-fixture path.

For a deployed stack, use the [facilitator provisioning and revocation procedure](STAGING-RUNBOOK.md#facilitators-and-access-review). Grants are created in the intended stack table and delivered privately using an access-restricted file.

### Admission and team formation

- Start with 40 participants, 10 teams and four players per team. The facilitator can configure 2–120 total seats, 1–30 teams, 2–4 players per team and a 1–90 minute admission window, within the combined team capacity. These are configuration bounds. Live capacity remains unmeasured.
- Start in draft. Use **Open admission**, then share the code with the class. Students select numbered teams, which are created when their first seat is committed. The server creates numbered pseudonyms and uses the game’s default avatar when no local save exists. The first student hosts. A waiting host can pass to a connected teammate. Connected students can start with two or more ready participants once the recovery window of any unavailable seat has passed.
- **Join Classroom** creates a 256-bit tab-scoped seat proof. The browser uses the classroom code and proof to open a scoped socket and request `CLASSROOM_OPTIONS`. After team selection, `CLASSROOM_JOIN` commits classroom capacity, room membership, session, binding and upgrade consumption together. The same proof returns the existing team after retries. The assigned classroom session requires a matching scoped upgrade for `RESUME`. The reconnect operation atomically replaces the previous connection.
- The browser offers the fixed `shieldquest-classroom` subprotocol alongside the classroom join or resume proof. API Gateway echoes the fixed protocol. It never echoes the proof. The upgrade checks the exact origin, validates the credential and applies the separate budgets below before accepting a scoped connection. Existing public room codes still use the ordinary admission path. [API Gateway WebSocket subprotocol support](https://docs.aws.amazon.com/apigateway/latest/developerguide/websocket-connect-route-subprotocol.html)
- Public upgrades remain capped at 20 per IP per minute. Classroom defaults are 240 upgrade probes per IP, 180 verified upgrades per classroom per IP, 480 per classroom, 1,800 across the service, and 12 per seat proof or resume session, all per minute. These bounds include reconnects. Two successful upgrades are expected for first entry. Set `CLASSROOM_RATES` locally, or CDK context `classroomRates` as a JSON object, with keys `publicIp`, `classroomProbeIp`, `classroomIp`, `classroomTotal`, `global` and `participant` to override defaults. Room creation/lookup also has a per-connection request cap. Control and movement validation and throttling continue through the existing lobby service.
- Share the classroom code only with the intended group. Someone with the code can request a seat while admission is open and consume the bounded capacity. Bearer proofs support reconnect and must be protected, including at proxies. A retry using the same proof can replace the old connection but cannot allocate a new seat. The design does not enforce one seat per physical person or browser across independently created tabs.

### Dashboard and lifecycle

1. Choose **Facilitator**, sign in, configure a classroom and choose **Create classroom**. Choose **Open admission** and **Show join screen** to project the code, admission state, counts and instructions.
2. Inspect a team to see current objective, activity, board progress, readiness and interrupted seats. The summary also shows the server’s elapsed mission clock, overtime, completed SHIELD activities and report status. Overtime does not raise an assistance indicator. Disconnection, elapsed recovery, outstanding handoff, blocked readiness or a waiting cutscene may raise one.
3. Use **Release roles** for an interrupted participant while their seat is eligible and a teammate remains online. The server checks the facilitator’s grant, the room’s exact classroom association and the current recovery deadline. It calls the same role transition and redistribution used by student hosts. The release records the facilitator’s opaque ID, participant ID and time. Scores, assessments and accepted board placements stay with the original run.
4. **Close admission** blocks new seats. Existing teams can reconnect, ready up and play. **End classroom** requires a confirmation and blocks new admission and new starts. Active teams can finish within their existing expiry. The facilitator can close an abandoned team after every seat is disconnected and the relevant recovery periods expire. A seat stays recorded against the classroom capacity for that session, including after abandonment. Team numbers are never reassigned to different room instances.
5. The classroom’s session window is two hours. Membership and admission expiry are enforced using server time, including when expired DynamoDB records are still present. Active seats follow the chapter’s normal recovery policy. The facilitator can still view previously admitted students and room progress while records remain available.

The dashboard polls only the selected classroom while visible, once every 10 seconds. It fetches at most one selected room detail alongside the overview. Production reads project operational fields and request scene readiness only when inspecting a loading room. The dashboard receives no movement stream or gameplay definitions. The room still holds authoritative gameplay and private assessment data, so projected reads do not reduce the billed item size. [DynamoDB read capacity](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/read-write-operations.html)

### Privacy and infrastructure

The service collects pseudonyms, opaque IDs, avatar choices, team association, connection and recovery timestamps, room progress and intervention records to run the session. Short-lived rate-limit counters use a digest of the observed IP address. It does not ask students for names, email addresses, birth dates or school IDs. Operational views omit student answers, scores, histories, private assignments, answer keys and credentials. The classroom overview keeps only a team’s report completion flag once the room is gone. Structured logs capture classroom creation, admission changes and decisions, team assignment, facilitator operations, abandonment closure and handoff with opaque identifiers and timestamps. Gateway access logging includes route, request ID and status. Keep data tracing and request-header logging disabled.

The existing room expiry and DynamoDB TTL retention continue to govern assessment data. Facilitator closure keeps the room item and does not shorten its existing TTL. The classroom and code have a short post-expiry cleanup window, while grant and session records expire independently. Logs retain their existing two-week policy. DynamoDB TTL deletion is asynchronous. Production still needs an agreed records retention and deletion policy, including whether exports are permitted and who can administer them.

CDK uses the existing WebSocket API, connect/message/disconnect Lambdas, table and log groups. It adds scoped IAM key prefixes and gives connection, classroom lookup, classroom join and resume their own route throttles. The dashboard and admission add no database index or separate service. The classroom-wide capacity row and shared counters can contend during large bursts. Local MemoryStore timings do not predict AWS concurrency, quota, latency or costs. Validate the Lambda proxy upgrade, IAM transactions, browser credentials, stage throttles and DynamoDB behavior against approved staging infrastructure before a school event. Institutional sign-in, credential rotation procedures and sustained load testing are later work.

### Local verification

Use a dedicated local lobby process for the integration test. Set `LOCAL_FACILITATOR_TOKENS` to one or more comma-separated 43-character base64url credentials generated locally, then start the server with `npm run local --prefix infra/multiplayer`. Keep `LOCAL_CHAPTER_FIXTURE` unset for regular chapter play. Set the frontend’s `VITE_SHIELDQUEST_LOBBY_URL` to that server. The main screen has **Join Classroom** and **Facilitator** even before a player starts a local save.

Run `npm run test:classroom-local --prefix infra/multiplayer` with `CLASSROOM_TEST_FACILITATOR` matching the local fixture. The test uses loopback by design. Optional settings include `CLASSROOM_TEST_URL` and `CLASSROOM_TEST_ORIGIN`. It fills the ordinary IP bucket, admits 40 simulated students into 10 teams through actual WebSocket upgrades, rejects a 41st admission and reconnects all 40 to their original rooms. Restart the dedicated service between runs for a clean class and rate window.

One loopback run admitted 40 simulated students in 192 ms and recovered all 40 in 84 ms. A 10-team overview was 2,824 bytes in response to a 197-byte request. One four-seat detail was 1,135 bytes in response to a 240-byte request. At a ten-second refresh interval this is about 18.1 kB/min for the overview, or 26.4 kB/min with one detail open, counting JSON payloads in both directions.

Six isolated Chrome clients used real loopback WebSockets with the normal Chapter 1 content. Two facilitators created separate classrooms, opened admission, projected their codes and could not read each other’s rooms. Four students formed two teams, and a resume attempt through the wrong classroom was rejected. The 320 px touch client recovered from socket loss and the 375 px touch client used the same tab after a reload. Each team started a distinct run. Team 2 advanced an opening cue while Team 1 stayed on its previous cue. A facilitator inspected Team 1 and released an interrupted student’s roles. Closing admission and ending the class left both active runs playable, and the interrupted student restored their original scene afterward. Chrome reported no runtime exceptions. The dashboard recorded 10 overview or detail responses, with a largest payload of 1,112 bytes and zero movement frames in that browser run.

The frontend and backend TypeScript checks, all 60 automated tests, production build and local CDK synthesis passed. The generated Lambda handler loaded with the bundled neighbourhood map, and the local facilitator fixture was absent from the production bundle. Run `npm test --prefix infra/multiplayer`, `npm run build` and the local CDK command above to repeat those checks. Phase 5E.3 can add an explicitly separate assessment permission, settle retention and deletion requirements, and define anonymised reporting independently of the operational dashboard.

| Area | Phase 5E.2 changes |
| --- | --- |
| Server | `infra/multiplayer/src/classroomModel.ts`, `classroomProtocol.ts`, `classroomService.ts`, `facilitatorAdmin.ts`, `model.ts`, `service.ts`, `recovery.ts` |
| Infrastructure | `infra/multiplayer/src/dynamo.ts`, `handlers.ts`, `local.ts`, `stack.ts`, `package.json` |
| Browser | `src/multiplayer/classroom.ts`, `classroomClient.ts`, `client.ts`, `protocol.ts`, `state.ts`, `src/components/ClassroomEntry.tsx`, `FacilitatorDashboard.tsx`, `ChapterEntry.tsx`, `ChapterSelection.tsx`, `MainMenu.tsx`, `MultiplayerLobby.tsx`, `src/App.tsx`, `src/styles/game.css` |
| Verification and documentation | `infra/multiplayer/test/classroom.test.ts`, `classroom-local.mjs` and both README files |

## Phase 5E.3 assessment integrity and reporting

### Architecture and exposure audit

| Surface | Findings |
| --- | --- |
| Browser practice code | `src/chapters/minimartShield.ts` defines the Chapter 1 practice questions, matching choices, keys and thresholds. `src/chapters/shield.ts` grades them, `src/components/ChapterShield.tsx` shows feedback, and `src/chapters/shieldHistory.ts` stores solo practice attempts under `shieldquest.chapter-assessments.v1:` in browser storage. |
| Legacy practice | `src/state/spotTheRisk.ts`, `holdBeforeActing.ts`, `identifyTheInfluence.ts`, `evaluateConsequences.ts`, `leadTheRightChoice.ts` and `defendYourCommunity.ts` define their own scoring and keys. The older Ripple assessment measures complete consequence chains. Chapter 1 Ripple scores links and keeps its four-of-six rule. |
| Public build | Vite delivers the Chapter 1 practice keys and narrative deductions in the main `dist/assets/index-*.js` application chunk. The lazy `main-*.js` Phaser chunk supplies the maps and scene engine. Public static files are the app shell, fonts and guardian assets. Vite’s production configuration emits no source maps by default. The bundle check crawls public text assets, including any maps present, for distinct controlled form identifiers and text. |
| Existing multiplayer practice | `cooperation.ts` grades the Chapter 1 practice questions on the server, using revision 1 and per-seat `teamAssessments` in the room’s chapter record. A player gets their own receipt immediately and result after their team closes the activity. The shared story and puzzles can disclose the practice solutions. The underlying room expires independently of classroom reporting. |
| Controlled wire and production fixtures | `controlledForms.ts` lives under the multiplayer backend. `GET_CONTROLLED_ASSESSMENT` projects prompts and choices. `SUBMIT_CONTROLLED_ASSESSMENT` returns only the caller’s submission receipt. The frontend uses WebSockets for forms and reports and defines no assessment HTTP route. Loopback chapter and facilitator fixtures remain in `local.ts`. The production handlers have no fixture switch. |

### Controlled forms and scoring

The **Classroom assessment** menu is available once a student’s classroom scene is acknowledged. One server-scored revision-1 form per competency uses scenarios and response IDs distinct from the minimart practice questions. Students get a private receipt and can do more cooperative practice before or after submission. Controlled scores and keys are withheld on the student interface throughout the run. The facilitator can access authorised aggregate scores and CSVs. Team practice follows the existing cadence and still gates the shared story. Controlled assessment completion does not gate the team report.

| Competency | Controlled revision 1 |
| --- | --- |
| S | At least six out of seven classifications, all four core sources and at most one false alarm. |
| H | Choose a response that pauses and checks the booking before intervening. |
| I | Identify the pressure source, method and requested action. All three must be correct. |
| E | Score at least four of six immediate and longer-term links, with choices used once per bank. |
| L | Choose a respectful opening, a constructive alternative and a safe next action. All three must be correct. |
| D | Choose a private channel, wording that preserves uncertainty and a safe follow-up. All three must be correct. |

The existing grading function validates the controlled tasks and the competency thresholds. The new item wording and distractor difficulty need educator review and pilot evidence. These forms are intended to assess the same competencies. Psychometric comparability remains unestablished. Students may infer answers, look up similar material or share what they saw outside the app. The reporting view describes observed in-game submissions. A future learning study needs separately validated forms and a defined pre/post analysis.

### Durable results and classroom access

| Key | Stored data |
| --- | --- |
| `ER#<classroom>` | Classroom name and opaque ID, chapter and form revisions, retention deadline, admitted participant IDs and room IDs. Enrolment appends to this index in the same transaction as admission. |
| `EI#<classroom>#<participant>` | Opaque participant, classroom, room and run IDs, chapter revision, stage, first submitted responses, score, maximum, mastery and submission time per competency, and separate counts of completed practice attempts. A missing controlled submission has no attempt record. |
| `ET#<classroom>#<room>` | Team start and completion milestones, active clock data, initial and final participant counts, difficulty, overtime inputs, completed activity IDs, report completion, observed disconnect and reconnect counts and authorised role release count. This record has no student scores. |

These items share the existing DynamoDB table. Classrooms created with Phase 5E.3 acquire result records. Older classroom rooms keep their existing cooperative practice state. Controlled writes use the authenticated player and matching classroom/run, compare the stored assessment revision, and conditionally put one participant item. A matching retry returns the original receipt. A different response for an accepted first submission is rejected. Practice changes only its own counter. Role transfer does not change the participant ID that owns a submission.

The current stage is `in-game`. A later approved release can associate new pre-game, post-game or follow-up forms with the same classroom-scoped pseudonym by adding stage-specific assessment IDs and immutable revisions. Keep old revisions available for their active windows and preserve their IDs in exports. Cross-classroom linkage would require a separately approved pseudonymisation and study protocol. The app currently has no student account or cross-classroom identity.

### Facilitator workflow and report definitions

1. Sign in under **Facilitator** and select your classroom. **Classroom operations** continues to show admission and live progress.
2. Choose **Assessment results** to load the retained cohort. Refresh after students submit. A facilitator can select an archived classroom while the results and their grant are still valid. The operator can issue a fresh scoped credential using the retained classroom ID after the operational room data expires. The issuing operator also needs read access to `ER#*` for that lookup.
3. Use **Download individual CSV** for six rows per admitted participant and **Download team CSV** for one row per formed team. The server authorises and audits every export page. Download after teams finish and submissions have ended for a consistent cohort snapshot.

| Measure | Numerator and denominator |
| --- | --- |
| Chapter participation | Seats included in an initial run roster ÷ admitted seats. A student admitted to a waiting room has yet to start. |
| Chapter completion | Teams that filed the investigation report ÷ teams that started. Filing is the current chapter’s completion milestone. |
| Assessment submission | First submissions for the competency ÷ started seats. Overall coverage shows seats with six submissions, seats that started with none, and seats that started with fewer than six. |
| First-attempt mastery | Mastered first submissions ÷ submitted first assessments, and mastered first submissions ÷ all started seats. Missing entries stay visible. |
| Mean first score | Arithmetic mean of the submitted scores for that competency when all those scores have the same maximum. Averages across different competencies are omitted. |
| Practice participation | Started seats with at least one completed cooperative practice attempt ÷ started seats. The total includes the first team practice submission and any retries. |
| Team report completion | Teams that filed ÷ formed teams. |
| Average mission duration | Mean active gameplay time among teams that filed, including relaxed runs and excluding cinematic pauses. |
| Overtime | Completed timed teams whose active duration reached the limit ÷ completed timed teams. |

### CSV schema

- **Individual.** `classroom_id,room_id,run_id,participant_id,chapter_id,chapter_revision,competency,assessment_id,assessment_revision,assessment_mode,assessment_stage,submission_status,first_score,max_score,mastery_status,first_submitted_at,practice_attempt_count`. Status values are `submitted`, `missing` and `never_started`. Missing and never-started entries have blank score, mastery and submission timestamp cells.
- **Team.** `classroom_id,room_id,run_id,chapter_id,chapter_revision,difficulty,initial_participant_count,final_participant_count,mission_started_at,mission_completed_at,mission_completion_status,report_filed,mission_duration_ms,overtime,completed_activity_count,disconnect_count,reconnect_count,role_handoff_count`. Incomplete teams have blank duration and overtime fields. Counts reflect server-observed transitions. A machine that disappears after the last observation may leave an unrecorded interruption.
- Timestamps are ISO 8601 UTC. CSV uses CRLF lines, escaped quotes and spreadsheet formula-prefix neutralisation. Individual exports use opaque IDs and scores without raw responses. No export includes resume credentials or answer keys.

### Retention, deletion and production limits

Controlled responses are kept for scoring traceability and are excluded from normal facilitator projections and exports. Team and individual result items have the same fixed deadline, calculated from the classroom’s operational expiry. Staging defaults to 7 additional days. Loopback and future production default to 30. Set `ASSESSMENT_RETENTION_DAYS` in the loopback service or CDK context `assessmentRetentionDays` to 1–365 days for newly created classrooms. The server stops serving expired result records even before DynamoDB TTL cleanup. Treat pseudonyms and downloads as potentially identifiable. See the [staging retention schedule](STAGING-RUNBOOK.md#retention-and-deletion) for other record types and logs.

For early deletion, end admission, let active runs reach their expiry, and have an authorised table operator capture the classroom’s `ER#` manifest in the approved deletion record. Delete the manifest first to block new exports, then delete its exact `EI#` and `ET#` keys and verify their absence with strongly consistent reads. To remove one participant only, atomically delete that participant’s `EI#` row and remove their ID from the manifest using its revision. Team data is aggregated. Coordinate removal of downloaded copies and any backups under the approved retention policy. Review applicable school requirements before selecting the retention window or conducting a study.

Ordinary dashboard refresh does not fetch assessment records. The reporting view reads only exact classroom keys, using strongly consistent DynamoDB batches of at most 24 projected rows. CSV pages use at most ten seats or teams to stay below WebSocket frame limits. Every page rechecks facilitator authorisation. Pages can observe changes made during an active session. There is no single database snapshot spanning a multi-page download. Indexed admissions add a small number of writes to the existing admission transaction. Movement remains on its own item. Assessment submission adds one durable put and transactional checks for room and session. No new service or database index was needed. AWS command and quota behaviour remains to be validated on approved staging infrastructure. [DynamoDB partition-key IAM conditions](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/specifying-conditions.html)

### Verification and changed files

Run the normal frontend and backend TypeScript checks, `npm test --prefix infra/multiplayer`, `npm run build`, `npm run test:assessment-bundle --prefix infra/multiplayer` and local CDK synthesis. Start the normal loopback lobby with `LOCAL_FACILITATOR_TOKENS` and the frontend with its configured WebSocket URL to reproduce the facilitator workflow.

Five isolated Chrome clients used real loopback WebSockets. Two students completed the normal Chapter 1 story and filed a report. The first student submitted one incorrect controlled assessment and five mastered assessments. The second mastered five and left one missing. A third student joined a separate team and never started. A lost socket restored the first student’s six receipts. Cooperative practice let the first player correct an earlier practice response, and its updated practice count left the controlled first score intact. The facilitator downloaded 18 individual CSV rows and two team rows. The exported score, submission statuses and recorded mission duration matched the persisted items. A second facilitator’s cross-classroom export and the original facilitator’s export after credential revocation both failed.

| Local measurement | Observation |
| --- | --- |
| Controlled submission | 221–411 bytes per request. The observed service time for accepted attempts was 0.64–4.29 ms in MemoryStore. Each accepted attempt used four logical reads, two transaction checks and one put. A changed retry wrote zero items. |
| Three-seat summary | 717 bytes for the result JSON, 11 logical item reads and 1.14 ms of local service time. |
| Individual CSV | 4,535 bytes, nine logical item reads and 3.17 ms of local service time. |
| Team CSV | 667 bytes, eight logical item reads and 0.89 ms of local service time. |
| Storage sample | The six-attempt participant item was about 2.2 kB of JSON, including raw first responses. The completed team item was 785 bytes. DynamoDB item accounting and capacity costs can differ from these serialised sizes. |

These times cover one loopback cohort and exclude browser rendering, network travel, logging and production DynamoDB latency. The bundle check inspected 11 public text assets and found zero controlled form fingerprints and zero source maps. It found the expected practice material in the main application chunk. Local CDK synthesis and package loading verified the 14-day test configuration and assessment key permissions. Live AWS verification remains pending.

| Area | Phase 5E.3 changes |
| --- | --- |
| Controlled content and persistence | `infra/multiplayer/src/controlledForms.ts`, `assessmentRecords.ts`, `assessmentCsv.ts`, `model.ts`, `service.ts` |
| Classroom, storage and infrastructure | `infra/multiplayer/src/classroomModel.ts`, `classroomProtocol.ts`, `classroomService.ts`, `dynamo.ts`, `facilitatorAdmin.ts`, `handlers.ts`, `local.ts`, `stack.ts` |
| Browser | `src/multiplayer/assessment.ts`, `classroom.ts`, `client.ts`, `protocol.ts`, `state.ts`, `src/components/ControlledAssessment.tsx`, `AssessmentReporting.tsx`, `FacilitatorDashboard.tsx`, `ChapterEntry.tsx`, `ChapterSelection.tsx`, `MultiplayerLobby.tsx`, `src/styles/game.css` |
| Verification and documentation | `infra/multiplayer/test/assessment.test.ts`, `assessment-bundle.ts`, `classroom.test.ts`, `infra/multiplayer/package.json` and both README files |

Phase 5E.4 should measure sustained classroom bursts with approved AWS infrastructure, including reporting during active games, concurrent grading, DynamoDB item growth, and revocation and expiry under load. An educator review of the controlled variants and a documented school retention process remain necessary before using scores in a learning study.

## Phase 5E.4 local verification

See the [performance report](PERFORMANCE.md) for the classroom scenarios, network and database measurements, repeatable Chrome checks, dependency audit and Singapore cost model. The [school outreach runbook](SCHOOL-RUNBOOK.md) lists staging, device, privacy and educator sign-off steps.
