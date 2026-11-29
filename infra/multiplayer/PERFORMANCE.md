# Phase 5E.4 performance and security

This report records the Phase 5E.4 baseline. See [Phase 7A staging verification](STAGING-VERIFICATION.md) for the end-to-end workload with rewards and purchases and the current staging cost model.

## Pre-change audit

| Priority | Finding | Evidence and decision |
| --- | --- | --- |
| High | Sustained gameplay had no reusable classroom-scale benchmark | The local WebSocket test covers admission and resume. The full gameplay unit tests use MemoryStore and directly set position for focused assertions. Measure the normal wire and movement path before changing game state synchronisation. |
| High | Local records accumulated until process shutdown | MemoryStore had no TTL sweep. Production has DynamoDB TTL and logical expiry checks. Measure local cleanup separately from asynchronous AWS deletion. |
| High | Movement in a busy class can dominate AWS work | A sample reads binding, session, room and pose, checks two revisions and writes one motion item. It can fan out to three peers. At the 100 ms client cadence, 40 continuously moving students imply up to 400 inbound requests/s and 1,200 peer deliveries/s. Idle suppression and bounded interpolation already exist. Cross-scene poses also support team location indicators. |
| High | Admission, state and result contention need staged measurement | A classroom admission updates the classroom and result roster atomically. Each active team has a durable room key, per-seat motion items and separate assessment items. Concurrent editing, presence and movement can still contend on room conditions. Staging must measure conditional retries, throttles and concurrency. |
| Medium | Large initial application chunk | Phase 5E.3 emitted a 525 kB application chunk and a lazy 1,515 kB Phaser engine chunk before gzip. The title imports the facilitator dashboard, reporting, lobby and solo chapter modules eagerly. Test deferring route-specific code while preserving active scene loading. |
| Medium | Snapshot traffic grows as the investigation progresses | Controls and heartbeat recovery carry authoritative room snapshots. Private replies can include the caller’s practice history. Dashboard operations project selected fields and reporting uses exact classroom keys and paginated CSVs. Measure before considering a versioned delta protocol. |
| Medium | HTTP and application errors need different visibility | Gateway access logs record route and status. Classroom operations already emit structured events. Add bounded control outcome reporting, leaving routine movement and private payloads outside logs. |

The audit covered the movement validator and interpolation, shared story and puzzle authority, student and facilitator authentication, recovery, assessment grading and exports, key-scoped DynamoDB transactions and projections, production fixture isolation, CDK route limits, existing browser verification and production assets. The existing assessment bundle check remains part of the release checks.

## Reproduce the loopback tests

From the repository root run `npm run --silent load --prefix infra/multiplayer -- --scenario C`. Substitute A, B, D, E or F for the other presets. The harness starts its own loopback WebSocket server with an isolated MemoryStore and fresh facilitator grants. It never connects to AWS or a stored classroom.

| Preset | Classrooms | Teams | Players | Sustained movement window |
| --- | ---: | ---: | ---: | ---: |
| A | 1 | 1 | 4 | 25 s |
| B | 1 | 4 | 16 | 45 s |
| C | 1 | 10 | 40 | 90 s |
| D | 1 | 20 | 80 | 90 s |
| E | 1 | 10 | 40 | 60 s, then all 40 disconnect and recover together at the timeline checkpoint |
| F | 2 | 10 total | 40 | 65 s per team, with separate operators and a rejected cross-classroom export |

Options include `--classrooms`, `--rooms` per classroom, `--players` per team, `--arrivals` per second, `--movement` in Hz, `--seconds`, `--seed`, `--difficulty`, `--puzzle-delay`, `--assessment-delay`, `--interrupt-percent`, `--offline-ms`, `--bursts`, `--reconnect-interval-ms`, `--latency-ms`, `--jitter-ms` and `--monitor-ms`. Delays and polling intervals are milliseconds. Preset E applies 25 ms of injected send delay with up to 30 ms of seeded jitter and a 750 ms intentional outage. Seeded paths and pacing choices are reproducible. Token issuance, network scheduling and transaction order retain their normal nondeterminism.

The harness goes through classroom lookup and admission, normal room ready/start, both story cutscenes, movement and door validation, evidence and witness prerequisites, all SHIELD activities, practice and six controlled submissions. It races two timeline edits and verifies the accepted placement. Completion requires the authoritative ending-ready checkpoint and a filed report. The reconnect preset tests duplicate first submissions, original-ID replay, stale movement rejection and facilitator handoff. Exports are checked for scoped rows, duplicate participants/competencies and fields that must stay private. Longer runs obey the real per-socket control cap. Client pacing and server retry counts are included in the JSON.

The runner emits one JSON object to stdout and returns a failure exit status when a target or scenario fails. Report files contain aggregate metrics without credentials, answer content or seat IDs. Timing percentiles start at send and end at a matched authoritative reply. Successful movement times end at the first matching peer delivery or doorway acknowledgement. Control timing excludes intentionally waiting for the next control budget window. Read, write, transactional condition and payload sizes are observed at the local service boundary. The process memory and CPU include the clients and server together. They are useful for comparing runs on the same host.

For Chrome verification, start Vite in development mode at `http://127.0.0.1:5180` with `VITE_SHIELDQUEST_LOBBY_URL=ws://127.0.0.1:8791`. Then run `npm run load:browser --prefix infra/multiplayer`. The driver starts and stops its own lobby at that address. The app’s production build requires secure WebSockets. Set `SHIELDQUEST_CHROME` if Chromium is installed in a different location. The driver uses browser controls for classroom admission, readiness, chapter start, touch input, notebook and assessment entry, and CSV downloads. It sends the rest of the authenticated gameplay inputs through each browser’s actual WebSocket. Chrome is isolated in test contexts and uses its Canvas renderer for headless verification.

## Measured results

Environment was Windows x64, Node.js 24.14.1, Intel Core Ultra 7 155H with 22 logical CPUs and 31 GiB of RAM. In each simulation the clients and one local MemoryStore WebSocket server ran in the same process. The seed was 58104. Times are from the local runs and have no AWS latency or DynamoDB provisioning implications.

| Scenario | Admitted | Teams filed | Controlled submissions | Duration | Control P50/P95/P99 | Movement P50/P95/P99 |
| --- | ---: | ---: | ---: | ---: | --- | --- |
| A | 4/4 | 1/1 | 24/24 | 47.25 s | 4.00 / 18.47 / 1,038.49 ms | 1.46 / 11.19 / 27.77 ms |
| B, first run | 16/16 | 4/4 | 60/96 | 115.92 s | 7.67 / 19.92 / 37.75 ms | 2.50 / 7.96 / 13.06 ms |
| B, same settings after driver correction | 16/16 | 4/4 | 96/96 | 105.52 s | 6.09 / 25.47 / 37.35 ms | 2.15 / 7.60 / 10.96 ms |
| C | 40/40 | 10/10 | 240/240 | 118.38 s | 12.43 / 42.20 / 54.27 ms | 4.42 / 15.82 / 33.41 ms |
| D | 80/80 | 20/20 | 480/480 | 118.77 s | 19.23 / 83.78 / 120.05 ms | 6.42 / 24.84 / 83.69 ms |
| E | 40/40 | 10/10 | 240/240 | 120.19 s | 51.68 / 72.85 / 176.29 ms | 48.66 / 66.82 / 85.85 ms |
| F | 40/40 | 10/10 | 240/240 | 120.11 s | 8.34 / 53.68 / 60.46 ms | 4.04 / 10.29 / 14.06 ms |

The first B run filed all reports but missed 36 assessments. The driver had put regular heartbeats behind its artificial per-window action pacing. Sixteen aged seats then received SESSION_REQUIRED. Heartbeats now use their reserved headroom independently, matching the browser. The same-setting rerun accepted every submission with zero unexpected errors. Scenario A also showed a local P99 outlier with an unresolved cause. It did not exceed the proposed P95 target. Profile activity timing and timeouts separately on the school network.

Scenario E recovered 40/40 seats. Recovery P50/P95/P99 after reconnection started was 208/243/253 ms, including the simulated send delays and restoring entry and scene state. It also preserved the accepted competing placements, rejected changed first responses, and completed a real facilitator handoff. Scenario F’s authorised exports contained only their two independent classrooms. The foreign export attempt was rejected.

Scenario C recorded 1,420 gameplay actions within its 2,370 measured controls. Its aggregate control P99 bounds the gameplay P95 at 54.3 ms because fewer than 2% of those gameplay actions could lie above it. The updated driver also reports the gameplay distribution directly. A supplemental eight-player drill recovered 16 seats across two successive bursts, accepted all 48 first submissions, and rejected two deliberately stale movement samples. Its gameplay P95 was 66.83 ms. With 180 ms imposed send delay and up to 100 ms more jitter in a separate four-player run, gameplay P95 was 283.62 ms and reconnect P95 was 774.60 ms. Both drills completed Chapter 1.

### Traffic, database and resource profile

| Scenario | Movement in/out | Other control in/out | Control CAS conflicts / retries | CPU | Peak RSS |
| --- | ---: | ---: | --- | ---: | ---: |
| A | 696 / 2,090 | 229 / 611 | 1 / 1 | 1.73 s | 93 MiB |
| B, rerun | 4,945 / 14,843 | 964 / 2,492 | 1 / 1 | 6.08 s | 96 MiB |
| C | 23,160 / 69,458 | 2,450 / 6,270 | 0 / 0 | 17.23 s | 143 MiB |
| D | 45,377 / 135,999 | 4,900 / 12,540 | 3 / 3 | 26.98 s | 191 MiB |
| E | 15,364 / 46,076 | 2,648 / 6,675 | 18 / 18 | 16.08 s | 133 MiB |
| F | 17,554 / 52,682 | 2,450 / 6,270 | 10 / 10 | 14.91 s | 142 MiB |

Facilitator traffic is counted separately in the JSON. Scenario C averaged 196 incoming movement messages/s and 587 peer or doorway responses/s over the entire run. The corresponding stress rates were 382 and 1,145. Mean motion payloads were 238 B in and 324 B out. Scenario C’s measured incoming and outgoing peaks across all routes were 329 and 903 messages/s. Scenario D peaked at 630 and 1,731. Compare staging movement rates separately to the 500/s movement throttle. In the continuously moving 10 Hz bound the rates are still up to 400/1,200 for 40 students and 800/2,400 for 80.

Scenario C logged 92,640 movement reads, 23,139 movement puts and 46,278 transactional checks. The control path logged 9,970 reads, 4,421 puts and 869 checks plus 2,450 rate counter updates. The D movement path logged 181,508 reads, 45,291 puts and 90,582 checks. The reported movement retries reflect early sample spacing, with eventual acceptance. Concurrent timeline races produced one expected BOARD_CONFLICT per room. Recovery produced 10 expected ASSESSMENT_RECORDED responses. Scenarios C through F had zero unexpected service errors or action timeouts in the recorded runs. The largest observed room item was 21,067 serialised bytes, session receipts reached 6,532 bytes and a controlled assessment item reached 2,159 bytes. The DynamoDB limit is 400 KiB per item. Local serialised bytes approximate storage and exclude AWS item accounting overhead.

Placement requests averaged 284 B in C and peaked at 297 B. ROOM_UPDATED frames, which cover ordinary controls and direct private snapshots, averaged 4,790 B and peaked at 11,858 B. These are well below the Gateway frame limit locally. Versioned snapshots restored the relevant shared and private state in the recovery drill. Cross-scene broadcasts still supply team location indicators, and motion remains independent of durable progress. A delta protocol would add recovery and ordering states. The measured payloads support retaining the existing snapshot approach while staging measures cost and callback pressure.

### Changes with before-and-after measurements

| Change | Before | After |
| --- | --- | --- |
| Removed ordinary binding rewrites | Preset A attempted 621 control puts in 229 measured control exchanges. Each ordinary committed mutation wrote its existing binding again. | Preset A attempted 428 control puts in 221 measured exchanges. Ordinary actions save one put a time. Binding creation and resume still write authentically. Pacing windows and background heartbeats account for differences in exchange counts. |
| Split route-specific frontend code | Main application JavaScript 525.04 kB, gzip 156.70 kB. | 432.00 kB, gzip 128.83 kB. About 18% smaller. Deferred facilitator, solo and lobby chunks are 13.45, 17.28 and 37.68 kB before gzip. |
| Added local TTL sweep | Expired records remained in MemoryStore until the process stopped. | The local expiry regression removes aged connections and movement, and cleared 96 abandoned lobbies across repeated simulated expiry windows. It preserves assessment retention. A sustained heap trend after hours of real use remains unverified. |

Phaser remains a lazy 1,515 kB chunk, approximately 353 kB gzipped, and the animated title background can load it after the application code. The source maps, fonts, published guardian art and maps were inspected. The preview and game share the Phaser chunk. No artwork or engine replacement was needed for the route split. Staging should measure cold-cache scene loading, memory and input response with real school devices and network conditions.

### Actual Chrome verification

Separate 2-, 3- and 4-student teams completed the normal chapter in isolated Chrome clients over real loopback WebSockets. Each filed the final report and downloaded the individual and team CSVs from the facilitator UI. Touch clients entered classrooms, used the notebook and joystick, opened the controlled form and completed submissions. The four-player run checked a 320 px portrait-to-landscape resize, foregrounded and reconnected an interrupted seat, and verified its existing assessment receipt after facilitator handoff. The largest facilitator layout tested was desktop, and the four-player run used an 820 px facilitator viewport.

| Chrome group | Student viewports | Title first contentful paint | End-scene frame interval sample | JS heap per student at end |
| --- | --- | --- | --- | --- |
| 2 | Desktop, 320 px | 332–380 ms | 16.7 ms | 13.3–15.6 MiB |
| 3 | Desktop, 320 and 375 px | 408–528 ms | 19.5–40.3 ms | 14.8–17.5 MiB |
| 4 | Desktop, 320, 375 and 430 px | 392–456 ms | 23.6–55.6 ms | 12.9–18.5 MiB |

The browser figures are development-mode samples from headless Chrome with Canvas and mobile emulation. The frame sample is a short foreground end-scene average with the other headless clients running. The 55.6 ms result warrants physical-device measurements. It does not establish a mobile frame-rate target. An early browser run reached the per-socket limit because the driver added its own requests to UI traffic. The browser driver now budgets for both streams. A later four-player test caught a stale driver pose after actual joystick input. The driver now refreshes the authoritative pose before continuing. The final four-player run recorded zero unexpected errors.

### Singapore cost results

| Classroom sessions | Estimated charge |
| ---: | ---: |
| 1 | USD 0.26 |
| 5 | USD 1.29 |
| 20 | USD 5.17 |
| 100 | USD 25.85 |

One modelled session uses about 101,378 billable WebSocket message units, 276,997 estimated read request units and 106,785 estimated write request units. The rounded totals include connection minutes, Lambda, database storage, logs, outbound transfer and the configured static-hosting allowance. They are usage-based estimates at the documented first paid rates. They exclude taxes and account-specific discounts or fixed charges. Treat staging billing and billed Lambda durations as the next evidence.

## Security, assessment integrity and expiry

The regression suite checks origin and payload handling, admission and session scope, participant and facilitator permissions, expiry and revocation, duplicate admission and first submissions, puzzle ownership, stale sockets and movement ordering, private-entry ownership, classroom limits, CSV formula prefixes and cross-classroom export denial. The new oversized UTF-8 body test verifies the byte limit before session creation. Session resumption still checks the authoritative session revision after ordinary binding writes were removed. The browser bundle test inspects static text assets and any source maps for controlled-form fingerprints. The controlled score, attempts and accepted placements remain scoped to their original participant and room.

The dependency audit initially found two linked moderate entries for the CDK tooling dependency chain. Updating the lockfile from aws-cdk-lib 2.277.0 to 2.278.0 moved its nested minimatch from 10.2.6 to 11.0.9. The subsequent complete and production-only npm audits reported zero known advisories in both packages at check time. [minimatch advisory](https://github.com/advisories/GHSA-g3hv-75wg-m249)

The frontend and backend TypeScript checks, all 66 automated tests, the production build, bundle inspection and local CDK synthesis passed. The bundle check scanned 16 emitted public text assets, found the expected practice content and found zero controlled form fingerprints or source maps. The generated Lambda package loaded with its packaged map. The local-only fixture switches were absent from the production handler.

The local sweep now removes expired rows and reports counts by type. The local cleanup regression ages an abandoned room, connection, motion and admission marker while retaining the classroom’s individual and team results. It models the documented manifest-first erasure order and verifies results become unreachable before the rows are removed. Cloud-side TTL deletion time, operator IAM for manual deletion, backups and retention policy require an approved staging check. Logical server expiry remains independent of physical deletion. Browser and facilitator credentials are bearer secrets. The school still needs TLS, credential-handling procedures, a retention decision and educator review of the forms. Technical integrity does not establish independent learning or educational efficacy.

Keep server source, Lambda deployment assets and the synthetic harness out of public hosting. The test driver knows the controlled responses it needs to verify grading. These files belong on the backend or in the development workspace. The frontend check covers only the files delivered by the public build.

Structured application logs now identify sampled control failures and successful reconnects with stable room identifiers and an outcome. Gateway access logs capture request, route and status. The facilitator dashboard supplies scoped classroom, team and connected counts. Use Gateway error and integration latency metrics, Lambda errors/throttles and concurrency, DynamoDB throttling, conditional conflicts and TTL deletions, and CloudWatch log ingestion as staging signals. Routine successful movement stays outside application logs. The [school runbook](SCHOOL-RUNBOOK.md) lists troubleshooting and duty-of-care checks.

## AWS deployment and cost model

The CDK stack uses an API Gateway WebSocket stage, Node.js Lambdas, an on-demand DynamoDB table without secondary indexes, key-scoped IAM and 14-day CloudWatch logs. The stack configures the default route at 30 requests/s and a burst of 60. Movement has a 500 requests/s burst and rate cap, and connect and classroom admission have dedicated route settings. The local simulator does not apply API Gateway route, concurrency or partition quotas. The aggregate control bursts are a specific staging risk. Use measured peak and sustained stage metrics before setting deployed throttles or concurrency. Movement still reads and validates four entities and uses two condition checks plus one motion write per accepted sample. No Lambda warm-memory coalescing or cache was introduced.

Singapore is the intended region in this model. API Gateway documents a default regional 500 new WebSocket connections/s, a two-hour connection lifetime, a ten-minute idle timeout, 32 KiB frames and 128 KiB messages. Confirm the account’s actual adjustable quotas and competing traffic. Lambda concurrency is approximately arrival rate multiplied by actual execution time. Test cold starts and callback failures at the target AWS account. Check DynamoDB item sizes against its 400 KiB limit and observe on-demand scaling, conditional conflicts around classroom/room keys, and exported batch reads. Separation of staging and school environments is required before any real data is collected. [API Gateway WebSocket quotas](https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-execution-service-websocket-limits-table.html), [Lambda quotas](https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html), [DynamoDB limits](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Constraints.html)

Run `npm run --silent cost --prefix infra/multiplayer -- --metrics <absolute-C-results.json> --config load/singapore-cost-inputs.json` for estimates of one, five, twenty and one hundred sessions. The inputs use the public Singapore first paid rates verified on 29 November 2026, with no free-tier credit. The script uses the measured JSON body sizes rounded to 32 KiB message units, estimated connection minutes, route invocations, assumed billed Lambda duration at 256 MB, estimated DynamoDB 4 KiB read and 1 KiB write rounding and transaction multipliers, and configured storage and logging assumptions. The connection and storage estimates include 45-minute educational sessions, configured retention, and one measured gameplay replay per session. The cost model does not extrapolate 90 seconds of simulated movement to a full 45 minutes of continuous movement. Set the assumptions for the intended lesson and replace Lambda timing with staging measurements. The output provides usage and dollars separately, and marks unavailable prices rather than treating them as zero.

[Singapore API Gateway Price List](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonApiGateway/current/ap-southeast-1/index.json), [Singapore Lambda Price List](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AWSLambda/current/ap-southeast-1/index.json), [Singapore DynamoDB Price List](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonDynamoDB/current/ap-southeast-1/index.json), [Singapore CloudWatch Price List](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonCloudWatch/current/ap-southeast-1/index.json), [Singapore data transfer Price List](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AWSDataTransfer/current/ap-southeast-1/index.json), [Singapore Amplify Price List](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AWSAmplify/current/ap-southeast-1/index.json)

## Files and Phase 6A

| Area | Changed files |
| --- | --- |
| Repeatable benchmarks | `load/config.ts`, `load/wire.ts`, `load/gameplay.ts`, `load/telemetry.ts`, `load/run.ts`, `load/browser.ts` |
| Traffic and data path | `src/localServer.ts`, `src/local.ts`, `src/memory.ts`, `src/service.ts` under the multiplayer package |
| Frontend loading | Repository `src/App.tsx` |
| Tests and package tooling | `test/localIntegrity.test.ts`, multiplayer `package.json`, `package-lock.json` and `tsconfig.json` |
| Estimates and operations | `load/cost.ts`, `load/singapore-cost-inputs.json`, this guide, both README files and `SCHOOL-RUNBOOK.md` |

Keep the 40-player scenario, reconnect scenario, browser walkthrough and controlled-bundle inspection as a baseline when Phase 6A changes story progression. The [school runbook](SCHOOL-RUNBOOK.md#readiness-gates) lists what must be resolved before real outreach. Approved AWS staging, device and school-network checks, an educator review, operational privacy review and school playtesting remain separate from the local engineering baseline.
