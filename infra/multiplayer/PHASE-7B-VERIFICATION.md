# ShieldQuest Phase 7B verification

29 November 2026 · Singapore · Local release verified, awaiting external approval

## Release

| Item | Recorded value |
| --- | --- |
| Local staging branch | `staging` |
| Release commit | `bf66cbd4d1f912635f1f37cad23002d2e38d4f14` |
| Source branch | `feature/story-chapter-01` |
| Chapter content | `minimart-mystery:2` |
| Publication | Pending explicit approval and confirmation that the destination repository is private and restricted to authorised reviewers |
| AWS status | No account session, cloud provisioning, billing changes or staged artifact publication in this phase |

The release includes the reviewed 153-file feature worktree. The full-tree credential pattern scan and history checks found no matches for the tested AWS, GitHub, private-key and other common credential formats. The only environment file in scope was the empty-value `.env.example`. Local build, CDK output and dependency directories remain ignored. The controlled rubric and grading code live in the backend. Tests and load fixtures use synthetic records. Because the release contains the backend rubric, repository visibility and access need confirmation before any push. Credential scans cannot rule out every possible secret format.

## Deployment configuration and resource inventory

| Resource | Planned staging configuration |
| --- | --- |
| Account and region | Separate approved staging AWS account, `ap-southeast-1`. Confirm SSO access and the account ID before any write. |
| Amplify Hosting | One static app and one `staging` branch. App-level password protection before branch deployment. Automatic builds, previews and automatic branch discovery off. Use the AWS-generated branch domain. |
| API Gateway | One WebSocket API, one `lobby` stage and seven routes. Only exact staging HTTPS origins and confirmed tester egress CIDRs may connect. The stage's movement route defaults to 500 messages/s. |
| Lambda and IAM | Three Node.js 22, 256 MB handlers and three scoped roles. IAM limits logs and DynamoDB actions/key families per handler. Callbacks are scoped to the staging API and stage. |
| DynamoDB | One on-demand table, zero GSIs, AWS-managed encryption, deletion protection and a retained deletion policy. TTL enabled. Controlled results expire seven days after classroom expiry. |
| CloudWatch | Four log groups at 14 days. Gateway route, status and request ID only. Inspect Lambda errors, throttles and duration, DynamoDB throttles and transaction conflicts, and safe application event categories. |
| Optional bootstrap | Review the existing `CDKToolkit`. Create it only with separate approval if absent or incompatible. |
| Production and domain | Separate resources and credentials. No production or Porkbun changes are part of Phase 7B. |

Configure the hosted branch with `SHIELDQUEST_ENVIRONMENT=staging`, `SHIELDQUEST_RELEASE_COMMIT` equal to the recorded SHA, `SHIELDQUEST_LOBBY_API_ID` from `LobbyApiId`, and `VITE_SHIELDQUEST_LOBBY_URL` from `LobbyWebSocketUrl`. Confirm the stack's source and chapter outputs before starting the build. Keep hosting and facilitator credentials in the approved secret delivery channel. Probe unauthenticated requests to the branch root, the release manifest and a known chunk. Probe WSS from an off-list network and with an unapproved origin before admitting any cohort. [App creation access control](https://docs.aws.amazon.com/amplify/latest/APIReference/API_CreateApp.html) · [Amplify branch access](https://docs.aws.amazon.com/amplify/latest/userguide/access-control.html)

## Verification results

| Check | Result |
| --- | --- |
| Frontend and backend TypeScript | Passed on Node.js 22.23.3 |
| Automated suite | 79 passed |
| Vite production build | Passed. The largest chunk remains approximately 353 kB gzip. |
| Release-bound hosting build | Passed with a synthetic endpoint from a clean checkout at the release SHA. The manifest recorded Chapter 1 revision 2 and 29 verified hashes. |
| Controlled assessment bundle inspection | Staging-configured artifact scanned 20 public text assets with zero source maps or controlled-form fingerprints. |
| CDK synthesis | Offline synthesis tied to the exact SHA passed using a placeholder account and origin. The generated template had the expected resource counts, scoped IAM, on-demand table, seven-day assessment setting and 14-day log retention. The CommonJS bundle reported the known warning about the source-tree map fallback. |
| Earlier local capacity evidence | Phase 7A loopback tests completed 40/40 and 80/80 students with exact CSV counts and recovered 40/40 interrupted seats. Those tests used MemoryStore. |
| Live AWS, mobile and physical devices | Pending. No educator or school-network checks were performed in Phase 7B. |

### After deployment approval

1. Verify the logged-out host protection, HTTPS, the release manifest and authorized WSS handshake. Run solo gameplay and separate ordinary two-, three- and four-player missions. Verify shared evidence, individual inventories, team puzzle state, report acceptance and ending completion.
2. Open a synthetic classroom and join from approved networks, including a shared egress IP. Test admission and the facilitator dashboard, then verify private controlled submissions, immutable first attempts, both scoped CSV exports, an unauthorised facilitator denial and a revoked-grant denial.
3. Verify XP and coins, idempotent rewards, concurrent cosmetic purchases from one profile, duplicate purchase replay, wardrobe persistence and remote cosmetic rendering. Interrupt a session at a shared cue and verify recovery without losing its seat or duplicating its award. Inspect logs and metrics during all writes.
4. Run the approved 40-seat rehearsal and all-seat reconnect. Advance to an 80-seat rehearsal only after reviewing the 40-seat results, usage and route quotas. The existing load runner starts a local server. For live rehearsals use approved client sessions or a staging-targeted driver reviewed before use. Record concurrency, completion counts, error budget, transaction outcomes and P95. At 80 seats, stagger movement initially and stay within the deployed stage limits. A sustained 800-message/s movement test needs a separately reviewed quota plan.
5. Verify physical Android and iOS browsers against the [device matrix](STAGING-VERIFICATION.md#physical-device-and-network-matrix). Record devices and networks actually used. Keep educator and authorised school-network tests open until independently performed.

## Cost and budget settings

No AWS usage was created by this phase. Actual account costs are unmeasured. After approval, record account billable usage and cost by service from AWS Billing once the reporting data becomes available. The [Singapore model](STAGING-VERIFICATION.md#monthly-cost-model) estimates US$0.39 for one, US$1.48 for five and US$5.57 for twenty 40-seat sessions per month. This includes modeled Amplify build and hosting, WebSocket messages and minutes, Lambda, DynamoDB writes and storage, logging and transfer. It assumes no free-tier credits and excludes tax, optional alarms and unrelated account activity.

After explicit billing approval, create a monthly US$10 AWS cost budget scoped to the dedicated staging account. Use absolute thresholds, USD 5 `ACTUAL` and USD 10 `FORECASTED`, with one approved email subscriber for both. Read the budget and subscriber settings back after creation. AWS billing data is delayed and forecasts may need about five weeks of usage history. Check actual costs before and after each rehearsal while the forecast is unavailable. The alerts do not stop spending. [AWS Budgets notifications](https://docs.aws.amazon.com/aws-cost-management/latest/APIReference/API_budgets_Notification.html) · [AWS Budgets timing](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-best-practices.html)

## Approval checkpoints and rollback

1. **GitHub approval.** Confirm the private destination and explicitly allow pushing only the recorded SHA to `refs/heads/staging`. Confirm repository access and remote ref state before writing. Preserve `main`.
2. **AWS and billing approval.** Confirm the staging account and temporary role, the approved egress CIDRs, the budget recipient, the chargeable resources above and the GitHub App installation. AWS CLI v2 was not found on the local PATH. Install it or use approved AWS tooling before deployment. Verify a restricted app configuration first. Review the read-only CDK template diff, obtain separate bootstrap approval if needed, then deploy the isolated stack and manually publish the restricted build. Approve facilitator grant issuance and the synthetic load window.
3. **Rollback and cleanup.** Stop admission and builds, record the manifest and stack outputs, and check compatibility before restoring a previously verified backend and matching frontend. For a first deployment without a previous healthy version, take the restricted branch offline and stop further tests. Backend rollback does not restore stored data. After separate cleanup approval, remove the staging app and stack and verify which resources remain. The protected staging table is retained, so explicitly approve disabling its protection and deleting it. Review the budget and any test exports or backups. Preserve shared bootstrap resources unless separately approved for removal. Use the commands in the [staging runbook](STAGING-RUNBOOK.md#rollback-and-removal).
