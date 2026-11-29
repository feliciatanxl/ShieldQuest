# ShieldQuest Phase 7A verification

Phase 7A used synthetic participants on Windows loopback and placeholder AWS account IDs for synthesis. The existing branch is `feature/story-chapter-01`. There is no approved staging release commit. The existing branches include `main`, `origin/main` and feature branches. The proposed protected `staging` branch has yet to be published. See the [staging runbook](STAGING-RUNBOOK.md) for review, promotion and rollback.

## Repository and release checks

| Area | Evidence and open work |
| --- | --- |
| Application | Frontend and backend TypeScript passed. All 79 automated tests passed on Node 22.23.3. They exercise room/session boundaries, classroom admission, role handoff, assessment integrity, chapter/ending, progression, inventory and the new deployment/hosting guards. The separate 40-seat loopback classroom smoke recovered every seat and rejected simulated public-rate and classroom-capacity overflow. |
| Hosted artifact | Both lockfiles installed in a disposable, clean checkout using Node 22.23.3. The staging-configured Vite production build passed with a synthetic WSS endpoint. The manifest recorded Chapter 1 content revision 2 and 29 verified file hashes. The public bundle scan checked 20 text assets, zero source maps and zero controlled-form fingerprints. A local check matched a nested SPA route and excluded missing asset and certificate paths. Vite reported one large chunk, approximately 353 kB gzip. Measure load on physical devices and school networks. |
| Infrastructure | Staging and future-production templates synthesized offline with separate placeholder accounts in Singapore. Checked resource counts, route throttles, IAM scopes, retention and termination protection. The bundled Node handlers loaded with the packaged map and rejected a request from the off-list fixture. esbuild reports its CommonJS warning for the source-tree map fallback. CloudFormation deploy, real IAM, service quotas, managed log delivery, branch access and DNS/TLS require live checks. |
| Credentials and isolation | A path-only scan of active source and a history scan of active deployment paths returned no AWS access-key fingerprints. Controlled answers remain backend source. Public build variables allow only the WSS URL with a `VITE_` prefix. Confirm deployed headers, artifact inspection, scope isolation and credential expiry live. A pattern scan alone cannot establish that every prior commit or third-party integration is free of credentials. |
| Existing guides | The [lobby reference](README.md) describes protocol, keys, scoped reports, deletion and limits. [Phase 5E.4 performance](PERFORMANCE.md) is the historical data point. The [school runbook](SCHOOL-RUNBOOK.md) gives the facilitator and review workflow. The [Chapter 1 walkthrough](CHAPTER-1-COMPLETION.md) defines the ending and distinguishes a filed report from final completion. |

Application authentication binds a private session credential to its active socket, and room/classroom actions resolve membership server-side. Classroom admission uses short-lived grants and capacity limits. The facilitator request resolves a scoped grant and authorises export per page. Controlled first responses, profile ownership, reward idempotency, purchase idempotency, cosmetics equip ownership and chapter prerequisites are enforced in the service. Stage IP checks use the Gateway context source address, followed by exact Origin and the application protocol. A permitted NAT can still contain untrusted clients. Off-list denial runs in the connect Lambda, so requests rejected by that gate can still incur Gateway and Lambda usage. Static password access reduces exposure but does not authenticate WebSocket users. Check actual NAT/egress and treat unexpected allow or deny behavior as a release issue.

## Classroom regression

Seed 58104, Node 24.14.1, real local WebSockets and isolated MemoryStore. All scenarios played normal Chapter 1, filed reports, finished the ending, read back private reward receipts, polled the facilitator dashboard and verified the individual and team CSVs. Each eligible participant had one revision-specific receipt and the Phase 6C award of 200 XP and 80 coins. C and D simulated 90 seconds of movement. E used 60 seconds, one interruption of every seat, 750 ms nominal offline time and seeded latency/jitter.

| Scenario | Completed seats / teams | Controlled submissions / CSV rows (individual, team) | Reward receipts | Wall time | Staff polls |
| --- | --- | --- | --- | ---: | ---: |
| C, 40 students / 10 rooms | 40/40 and 10/10 | 240/240 · 240, 10 | 40/40 | 134.18 s | 13 |
| D, 80 students / 20 rooms | 80/80 and 20/20 | 480/480 · 480, 20 | 80/80 | 120.75 s | 12 |
| E, 40 students / 10 rooms | 40/40 and 10/10 | 240/240 · 240, 10 | 40/40 | 117.02 s | 11 |

| Scenario | Control P50 / P95 / P99 (ms) | Gameplay P95 (ms) | Reward commit P50 / P95 (ms) | Reward receipt retrieval P95 (ms) | Earlier Phase 5E.4 control P95 (ms) |
| --- | --- | ---: | --- | ---: | ---: |
| C | 24.96 / 90.65 / 127.25 | 87.53 | 0.85 / 1.97 | 39.62 | 42.20 |
| D | 41.14 / 118.52 / 155.90 | 90.91 | 0.85 / 1.13 | 36.36 | 83.78 |
| E | 59.29 / 126.26 / 177.75 | 92.27 | 0.91 / 1.28 | 61.08 | 72.85 |

Reward commit timings use one in-memory commit per team. E restored all 40 seats with reconnect P50/P95/P99 of 506.41/562.11/565.18 ms and exercised one facilitator handoff. Phase 5E.4 recorded E reconnect P95 of about 243 ms. The newer control and reconnect times were higher. These are separate local runs and the newer workload includes the ending and progression, so the measurements do not isolate the cause.

| Scenario | Reads | Writes | Condition checks | Counter writes | Commit attempts | Store conflicts | Peak inbound / outbound frames per second |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| C | 106,656 | 28,735 | 48,357 | 3,136 | 26,189 | 1 | 325 / 897 |
| D | 211,864 | 57,083 | 96,043 | 6,153 | 51,997 | 3 | 618 / 1,734 |
| E | 75,056 | 21,188 | 32,156 | 3,496 | 18,302 | 4 | 314 / 909 |

The operation counts describe the loopback store and Gateway/Lambda/DynamoDB have separate quotas and latency. No unexpected failure was recorded. Expected board conflicts were C 10, D 20 and E 10. E also attempted 10 repeated controlled first submissions and 10 stale movement updates, which were rejected as designed. Peak frames combine all routes. At 10 Hz, 80 continuously moving players could alone attempt 800 movement messages/s against a configured 500/s stage route. The 80-seat AWS test remains a separate load approval.

**Cosmetic purchase and recovery.** Two ordinary players completed Chapter 1 and earned the normal reward. Two connections for the same ordinary profile concurrently offered the 40-coin cap and 80-coin satchel against an 80-coin balance. The cap committed once and the satchel was rejected for insufficient coins. The winning socket was closed and reopened. Retrying the original purchase ID returned the same receipt, one owned cap and a 40-coin balance. The one successful store commit took 0.19 ms. Purchase action P95 was 4.07 ms across two races and recovery took 1.57 ms for the one retry. This run observed zero CAS conflicts. An automated regression separately exercises competing CAS changes. Peak stored sizes were profile 1,039 bytes, reward receipt 624 bytes and purchase receipt 437 bytes.

Run from the repository root, storing outputs in a temporary directory:

```powershell
npm run --silent load --prefix infra/multiplayer -- --scenario C > "$env:TEMP/shieldquest-C.json"
npm run --silent load --prefix infra/multiplayer -- --scenario D > "$env:TEMP/shieldquest-D.json"
npm run --silent load --prefix infra/multiplayer -- --scenario E > "$env:TEMP/shieldquest-E.json"
npm run --silent load:purchase --prefix infra/multiplayer > "$env:TEMP/shieldquest-purchases.json"
npm run --silent cost --prefix infra/multiplayer -- --metrics "$env:TEMP/shieldquest-C.json" --config load/staging-singapore-cost.json --purchases "$env:TEMP/shieldquest-purchases.json"
```

## Monthly cost model

Singapore first paid rates checked on 29 November 2026. The WebSocket model uses USD 1.15/million messages (32 KiB billable units) and USD 0.288/million connection minutes. Lambda x86 is USD 0.20/million requests and USD 0.0000166667/GB-second. DynamoDB on demand is USD 0.1425/million reads, USD 0.71/million writes and USD 0.285/GB-month with size and transaction multipliers applied. CloudWatch standard log ingest is USD 0.70/GB and archived storage is USD 0.03/GB-month. First paid Internet egress is USD 0.12/GB. Amplify standard is USD 0.01/build minute, USD 0.023/GB-month stored and USD 0.15/GB delivered. The model applies no free-tier credits. [API Gateway regional price list](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonApiGateway/current/ap-southeast-1/index.json) · [WebSocket billing units](https://aws.amazon.com/api-gateway/faqs/) · [Lambda regional price list](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AWSLambda/current/ap-southeast-1/index.json) · [DynamoDB regional price list](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonDynamoDB/current/ap-southeast-1/index.json) · [CloudWatch regional price list](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonCloudWatch/current/ap-southeast-1/index.json) · [Data transfer regional price list](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AWSDataTransfer/current/ap-southeast-1/index.json) · [Amplify pricing](https://aws.amazon.com/amplify/pricing/)

| Forty-seat sessions/month | Modeled USD/month |
| ---: | ---: |
| 1 | 0.39 |
| 5 | 1.48 |
| 20 | 5.57 |
| 100 | 27.38 |

Scenario C is a measured gameplay workload extended with 45 connected minutes, heartbeats and 50 MB hosting transfer per class. It assumes 256 MB Lambdas at mean 40/80/65 ms for movement/control/connections, four three-minute builds monthly, 0.01 GB monthly static storage and 14-day logs. It adds 100 ordinary profiles with inventory, 300 retained ordinary reward receipts, 100 retained purchase receipts and 100 successful ordinary purchases monthly. One modeled session month uses approximately 105,000 WebSocket messages, 1,885 connection minutes, 26,678 invocations, 296 GB-seconds, 286,000 RRUs and 119,000 WRUs. It applies 7-day controlled retention with a 3-day illustrative TTL lag. Long-term ordinary storage grows with adoption. Live billed duration, retries, busy movement, additional ordinary sessions, failed/repeated builds, paid alarms, backups, tax and unrelated account activity can change the bill. Refit after the first live rehearsal. The 100-session total describes model scale, beyond the initial staging scope.

## Live smoke and load acceptance

Run in the approved staging account after deployment. Record the deployed SHA and chapter revision, date, network, browser/device, log window, admission/reconnection rates, control latency, usage, and expected deny outcomes. Use only fabricated nicknames and classroom labels.

1. Open the exact staging URL over HTTPS. Verify auth on the default branch alias and optional staging domain, `/release.json`, checksum sample, notices, nested SPA fallback and caching. Compare release SHA, chapter revision and WSS endpoint with backend outputs. Confirm unauthorised HTTP access and WSS from an off-list network fail. Probe an unapproved Origin from a permitted network and confirm rejection.
2. On an approved network, play ordinary two-, three- and four-player missions. Verify worker invocations, scoped DynamoDB persistence, callback delivery, positions, shared puzzles, accepted report, ending summary and one reward per eligible participant. Refresh and resume the same session. Review Gateway log categories and Lambda metrics during this test.
3. Verify ordinary reward balance, chapter availability, successful purchase, concurrent insufficient-balance result, exact replay receipt after disconnect, persisted owned wardrobe, and remote cosmetic rendering in a new room. Attempt to equip an unowned cosmetic. Confirm another browser identity cannot obtain the first profile.
4. Issue two facilitator grants with different scopes. Create a synthetic classroom and test closed/open admission, several devices behind one shared IP, team capacity, reconnect and handoff. Complete all controlled competencies in one team. Leave one assessment missing in another and confirm a repeated first response leaves the original score intact. Verify dashboard counts and both CSVs. Test cross-classroom export denial, then revoke a test grant and confirm further export is denied. Check logical expiry against a test record which may still physically exist.
5. Stage arrivals for 40 synthetic seats across 10 teams, then run a coordinated 40-seat reconnect sequence from approved networks. Start with the device cohort and scale to supervised browsers or a reviewed staging driver. The current loopback runner starts its own MemoryStore. Record results, latency, Gateway throttling, DynamoDB metrics, Lambda duration/retries and costs. Require all intended teams and eligible receipts, exact CSV counts and zero unexpected admission, transaction or isolation failures. Investigate sustained control P95 above 750 ms or any recurring throttling before repeating. Obtain separate approval before an 80-seat AWS stress test.

## Physical device and network matrix

Every row is pending. Local automation and browser viewport emulation give different evidence from these device and network checks.

| Physical target | Browsers | Networks | Additional focus |
| --- | --- | --- | --- |
| Windows laptop/desktop | Chrome, Edge | Home Wi-Fi, authorised school Wi-Fi | Keyboard and focus, resize, two simultaneous profiles, shared NAT admission |
| macOS laptop, where available | Safari, Chrome | Home Wi-Fi, authorised school Wi-Fi | WebSocket handshake, ResizeObserver/canvas sizing, sleep/resume |
| Android phone | Chrome | Home Wi-Fi, mobile data from approved egress, authorised school Wi-Fi | Touch joystick, address bar resize, portrait/landscape, switch network mid-room |
| iPhone | Safari | Home Wi-Fi, mobile data from approved egress, authorised school Wi-Fi | Touch joystick, safe area, orientation, background/foreground, reconnect |
| iPad and available Android tablet | Safari on iPad, Chrome on Android | Home Wi-Fi, authorised school Wi-Fi, approved mobile data where available | Split view and orientation, touch targets, shop/wardrobe, cinematic layout |

For each device, check cold loading, navigation, shared puzzle actions, controlled form interaction and submission, ending cues, shop and wardrobe, remote cosmetics and recoverable reconnect after backgrounding. Exercise a lost connection at a shared cue. Record device/OS/browser versions and whether each location had approved egress. At school verify actual filter/NAT behavior with authorisation. Educator validation, privacy review and live school use remain separate approval gates.

## Assets and licensing

Current character variants, cosmetics, map, scenery and cinematics use local layers, palettes, geometry, dialogue and procedural graphics. The active source and public tree contained no shipped audio files in the formats checked. The hosted artifact includes project terms and licence notices for React/React DOM, scheduler, Phaser, eventemitter3, Lucide/Feather, and both Fontsource fonts. Preserve the individual Guardian artwork notice included in the public tree. Check the hosted notices against the final lockfile before release. [Upstream Feather MIT licence](https://raw.githubusercontent.com/feathericons/feather/v4.29.0/LICENSE)

Before public launch, secure the rights to publish the project assets under the Team SecurePi terms and record permission for supplied design/reference materials. Confirm the commercial arcade glyph lineage of Press Start 2P or use an independently cleared replacement. Keep legacy sprites/tiles of uncertain origin outside the hosted build. No working artwork was removed. See the [visual asset audit](../../ASSET_AUDIT.md) for the source inventory and the [project terms](../../LICENSE).

## Phase 7A files

| Area | Files |
| --- | --- |
| Hosted build and public configuration | `.nvmrc`, `.env.example`, `amplify.yml`, `amplify-rewrites.json`, `customHttp.yml`, `vite.config.ts`, `infra/multiplayer/src/hosting.ts`, `infra/multiplayer/src/hostingConfig.ts`, `infra/multiplayer/notices/feather-MIT.txt` |
| CDK, access and monitoring | `infra/multiplayer/src/deployment.ts`, `stack.ts`, `handlers.ts`, `dynamo.ts`, `facilitatorAdmin.ts` and `infra/multiplayer/test/deployment.test.ts` |
| Load and cost | `infra/multiplayer/package.json` and `infra/multiplayer/load/` files `gameplay.ts`, `run.ts`, `telemetry.ts`, `purchase.ts`, `cost.ts`, `staging-singapore-cost.json` |
| Runbooks and audit | `README.md`, `ASSET_AUDIT.md`, and `infra/multiplayer/` docs `README.md`, `PERFORMANCE.md`, `SCHOOL-RUNBOOK.md`, `STAGING-RUNBOOK.md`, `STAGING-VERIFICATION.md` |
