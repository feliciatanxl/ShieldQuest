# ShieldQuest AWS staging runbook

Phase 7A prepares a restricted, synthetic-data rehearsal. The current feature worktree contains uncommitted Phases 1–6 and Phase 7A changes. The existing HEAD `49cd7010ab3dc1415c77f7971711a163d21a68ba` lacks those changes. No staging release SHA has been approved. The checks in [Staging verification](STAGING-VERIFICATION.md) used the local worktree and a disposable hosting checkout.

## Architecture and configuration

The Amplify frontend serves static React/Vite files over HTTPS. The browser opens a WSS connection to the stack's `lobby` stage. API Gateway routes connections, disconnections, ordinary messages, movement, classroom options/join and resume to three Node.js 22 Lambdas. The handlers use one on-demand, AWS-managed encrypted DynamoDB table per stack. The single string partition key `pk` and existing keyed access patterns require no secondary indexes. Application CAS writes and DynamoDB transactions coordinate gameplay, controlled results, rewards and purchases. Lambda callbacks use the same WebSocket API; the frontend has no direct DynamoDB access.

| Setting | Local development | Staging | Future production |
| --- | --- | --- | --- |
| Account and region | Loopback, process memory | Dedicated approved account preferred, Singapore `ap-southeast-1` | Separate account preferred, Singapore `ap-southeast-1` |
| CDK stack | `ShieldQuestLobby` is a verification-only assembly | `ShieldQuestLobbyStaging` | `ShieldQuestLobbyProduction` |
| Hosting and WSS | Local Vite and `ws://127.0.0.1:8787` | Separate Amplify app, protected `staging` branch and exact stack WSS output | Separate app, protected `main` branch and exact production stack WSS output |
| Origins and network | Loopback | Exact Amplify branch HTTPS origin, approved tester egress CIDRs, optional staging custom origin after review | Exact approved production origin(s) |
| Logs and retention | Ephemeral process | 14-day logs, 7-day controlled results, TTL enabled, table deletion protection and retention | 30-day logs and provisional 30-day controlled results, TTL, table deletion protection and retention, PITR |
| Facilitators and fixtures | Explicit local tokens and optional loopback fixtures | Individually issued, short-lived grants in the staging table | Independent production grants; local fixtures are excluded from both Lambda deployments |

Singapore keeps the application services close to the intended users. Confirm Amplify availability, AWS account regional quotas, shared API Gateway logging configuration, Lambda concurrency and actual school-network latency before rollout. Amplify delivers over its managed CDN. No cross-region failover, replication or residency guarantee is configured. If using a shared account for the first rehearsal, keep the two stacks, apps, roles, tables, facilitator grants and browser origins independent.

The Gateway applies stage limits of 150/s for connect (burst 200), 80/s per dedicated admission/resume route (burst 100), 500/s for movement (burst 500), and 30/s for the default route (burst 60). Server-side per-IP, per-class and per-session budgets remain in force. Measure one shared egress IP in rehearsal before changing them. Above 40 seats, obtain load approval and measure movement separately from overall WebSocket ingress.

## Release and permissions

1. Review and capture the complete feature changes in an immutable commit. After explicit Git publishing approval, promote the reviewed SHA to a protected `staging` branch via the agreed PR workflow. If that workflow creates a merge commit, use its resulting SHA, rerun the gates and record the Chapter 1 content revision from the stack output. Require the same release record for any future PR to `main`. Keep the previous healthy commit and its deployment evidence for rollback.
2. Use AWS CLI v2 with IAM Identity Center and temporary credentials. Request a scoped staging deployment identity and a separate read-only verification identity. The deployer needs to assume the approved CDK deploy and asset-publishing roles, use CloudFormation for this stack, pass the designated CloudFormation execution role, and publish assets to the designated bootstrap bucket. Scope the execution role to the CloudFormation resources in the reviewed assembly (API Gateway V2, Lambda, DynamoDB, CloudWatch Logs and the generated IAM roles/policies), constraining `iam:PassRole` to approved roles and Lambda as the runtime service. First-time bootstrap needs separate approval and provisioning authority. Amplify/GitHub/app administration, AWS Budgets administration, and registrar access are separate permissions.
3. The Lambda roles write to their own log groups. The connect handler can access rate, classroom and grant keys. Message/disconnect roles use only their required table actions and partition-key families. Assessment paging is confined to individual and team keys, progression/purchase writes to `GP#` and `GR#`. The only callback path wildcard covers connection IDs under this API's `lobby/POST/@connections` resource. The code has no DynamoDB Scan or broad account callback permission. Use the synthesized policies and an approved cloud transaction to verify IAM conditions and callback behavior.
4. Confirm a school or internal tester egress CIDR, a separate off-list network for the denial check, an operator to watch AWS and the test device matrix. Obtain approval for any optional hostname, budget alerts and shared account changes. Keep credentials in the AWS CLI SSO cache, secure delivery tools and browser as needed. Use no learner identifiers in the rehearsal.

## Local preflight and offline synthesis

From a clean release checkout, use the Node version in `.nvmrc` and the two lockfiles.

```powershell
npm ci
npm ci --prefix infra/multiplayer
npm run typecheck
npm run typecheck --prefix infra/multiplayer
npm test --prefix infra/multiplayer
npm run build
npm run test:assessment-bundle --prefix infra/multiplayer
```

To exercise synthesis without credentials or AWS lookups, start a dedicated shell in `infra/multiplayer` and use placeholders. Close that shell afterward.

```powershell
$env:CDK_DEFAULT_ACCOUNT = '111122223333'
$env:CDK_DEFAULT_REGION = 'ap-southeast-1'
$env:CDK_OUTDIR = Join-Path ([IO.Path]::GetTempPath()) ("shieldquest-offline-" + [guid]::NewGuid())
$env:CDK_CONTEXT_JSON = @{
  deploymentEnvironment = 'staging'
  targetAccount = '111122223333'
  sourceRevision = ('1' * 40)
  allowedOrigins = 'https://staging.shieldquest.org'
  stagingSourceCidrs = '192.0.2.10/32'
} | ConvertTo-Json -Compress
node --import ./node_modules/tsx/dist/loader.mjs ./src/stack.ts
```

Review the generated `ShieldQuestLobbyStaging.template.json` and asset manifest. Check account/region, WebSocket route mapping and throttles, IAM conditions, TTL, public outputs, deletion controls, and the packaged map. Offline synthesis does not exercise CloudFormation, service quotas, live IAM transactions or API Gateway logging.

## Deployment checkpoints

Record the approved account, clean SHA, exact origin/CIDRs, retention settings, escalation owner and an end date for teardown in the release ticket. All AWS and GitHub changes below require explicit approval before execution.

1. **Read only.** From the release checkout, sign in and verify the target. Supply the three placeholders from the release record. Use exact HTTPS origins including the staging branch only. Obtain the default branch origin from Amplify before the backend rollout.

   ```powershell
   $env:AWS_PROFILE = '<approved-staging-sso-profile>'
   $env:AWS_REGION = 'ap-southeast-1'
   $env:AWS_DEFAULT_REGION = 'ap-southeast-1'
   $ApprovedAccount = '<approved-12-digit-account>'
   $ApprovedCommit = '<approved-full-commit>'
   $FrontendOrigins = '<exact-HTTPS-origin-from-Amplify>'
   $ApprovedCidrs = '<approved-tester-egress-CIDRs>'
   aws sso login --profile $env:AWS_PROFILE
   $account = aws sts get-caller-identity --query Account --output text
   if ($LASTEXITCODE -or $account -ne $ApprovedAccount) { throw 'Wrong AWS account' }
   if ((git rev-parse HEAD) -ne $ApprovedCommit -or (git status --porcelain)) { throw 'Wrong release checkout' }
   aws cloudformation describe-stacks --stack-name CDKToolkit --region ap-southeast-1 --query 'Stacks[].StackStatus'
   $cdkConfig = @('-c','deploymentEnvironment=staging','-c',"targetAccount=$ApprovedAccount",
     '-c',"sourceRevision=$ApprovedCommit",'-c',"allowedOrigins=$FrontendOrigins",
     '-c',"stagingSourceCidrs=$ApprovedCidrs",'-c','assessmentRetentionDays=7','-c','logRetentionDays=14')
   ```

2. **Approval required, creates/changes Amplify and GitHub configuration.** First confirm that repository access is restricted to reviewers authorised to see the backend assessment material. Create a separate Singapore staging Amplify Hosting app with password protection enabled at app creation, using a supported setup that enables access control before any branch deployment. Scope the regional Amplify GitHub App to the approved private repository. Connect `staging` only, with branch discovery, previews and automatic builds off. Deliver the hosting credential through the approved private channel. Use the AWS-generated branch domain for Phase 7B. Confirm the app has no backend provisioning role and no production variables. [Amplify GitHub access](https://docs.aws.amazon.com/amplify/latest/userguide/setting-up-GitHub-access.html) · [App creation access control](https://docs.aws.amazon.com/amplify/latest/APIReference/API_CreateApp.html) · [Branch access control](https://docs.aws.amazon.com/amplify/latest/userguide/access-control.html)
3. **Read-only infrastructure review.** From `infra/multiplayer` run `npm run cdk -- synth ShieldQuestLobbyStaging --no-lookups @cdkConfig` and `npm run cdk -- diff ShieldQuestLobbyStaging --method template --no-lookups @cdkConfig`. Stop on unexpected replacement, permissions expansion, region drift or resource sharing. Compare with offline synthesis. Have an account administrator confirm the API Gateway logging role/setup if the target requires it. The stack leaves shared regional settings in place.
4. **Approval required, creates or updates CDK bootstrap resources.** Only if the approved account lacks a compatible bootstrap, use `npm run cdk -- bootstrap "aws://$ApprovedAccount/ap-southeast-1"` with a separately reviewed bootstrap role/policy and no outside account trust. Bootstrap can create shared staging-account roles, an asset bucket and an ECR repository. Preserve any toolkit already in use.
5. **Approval required, creates/updates AWS resources.** Run from `infra/multiplayer`.

   ```powershell
   npm run cdk -- deploy ShieldQuestLobbyStaging --require-approval any-change @cdkConfig
   ```

   Expect one WebSocket API, seven routes, one stage, three Lambda handlers and scoped execution roles, one on-demand DynamoDB table without GSIs, and four log groups. Keep the stack outputs in the release ticket. If the stack fails, inspect events by logical ID and return to the review checkpoint before retrying.
6. **Read only.** Retrieve the stack outputs and compare region, environment, source SHA and chapter revision. Verify table status/TTL, Lambda logs and the expected Gateway stage in the designated account.

   ```powershell
   aws cloudformation describe-stacks --stack-name ShieldQuestLobbyStaging --region ap-southeast-1 --query 'Stacks[0].Outputs'
   aws dynamodb describe-time-to-live --table-name '<LobbyTableName>' --region ap-southeast-1
   aws apigatewayv2 get-stage --api-id '<LobbyApiId>' --stage-name lobby --region ap-southeast-1
   ```

7. **Approval required, changes Amplify configuration and publishes a staging build.** Enter the four variables as branch overrides. The build selects Node from `.nvmrc`, uses both lockfiles, runs Vite, records per-file SHA-256 values in `/release.json`, publishes notices and scans for controlled forms. A failed gate means no candidate release. Keep the last verified build and check the logs and deployed release manifest before retrying. [Amplify branch variables](https://docs.aws.amazon.com/amplify/latest/userguide/environment-variables.html)

   | Variable | Staging value |
   | --- | --- |
   | `SHIELDQUEST_ENVIRONMENT` | `staging` |
   | `SHIELDQUEST_LOBBY_API_ID` | Verified staging `LobbyApiId` |
   | `SHIELDQUEST_RELEASE_COMMIT` | Reviewed full SHA, equal to `SourceRevision` |
   | `VITE_SHIELDQUEST_LOBBY_URL` | Verified staging `LobbyWebSocketUrl`, exact `wss://<LobbyApiId>.execute-api.ap-southeast-1.amazonaws.com/lobby` |

   Remove app-level endpoint defaults and private `VITE_*` values. Import [amplify-rewrites.json](../../amplify-rewrites.json) in **Rewrites and redirects**. The checked-in [customHttp.yml](../../customHttp.yml) defines security/cache headers. Start the approved SHA manually. Confirm a nested SPA URL gets HTML and can fetch its root-relative chunks, missing assets return an error and immutable assets are cached while HTML revalidates and the release manifest is uncached. Try the default branch alias from an unauthorised browser. [Amplify rewrites](https://docs.aws.amazon.com/amplify/latest/userguide/redirects.html) · [Custom headers](https://docs.aws.amazon.com/amplify/latest/userguide/setting-custom-headers.html)
8. Perform the smoke tests in [Staging verification](STAGING-VERIFICATION.md). Proceed to 40 seats after the two-, three- and four-player smoke tests, denial checks and live write checks succeed and the rehearsal is approved. Advance to the approved 80-seat rehearsal only after the 40-seat results and observed costs pass review. Test 80 concurrent seats with staggered movement first. Review Gateway account and route quotas before any separately approved, sustained 800-movement-message/s test.

## Domain and Porkbun

Phase 7B uses only the password-protected Amplify branch URL. The custom-domain procedure is for a future phase and requires separate approval for both an Amplify domain association and Porkbun records. For an optional staging alias, add `staging.shieldquest.org` to the staging app and map only that subdomain to `staging`. Disable automatic subdomain assignment. Snapshot the Porkbun DNS records before edits. Enter the staging CNAME and ACM ownership/renewal validation CNAME exactly as Amplify displays them. Preserve the existing root, `www`, mail, TXT, CAA and nameserver records. Review any existing CAA restrictions before requesting a certificate. Keep validation records while certificate renewal depends on them.

Wait for DNS propagation and Amplify domain activation. Verify DNS answers, TLS/hostname, redirects, protected branch access and the release manifest. Add the new exact HTTPS origin to the staging stack through the approved deployment process, then repeat the WSS connect/deny checks. Keep the original origin while the new address is verified. Future production can map `shieldquest.org` as canonical and redirect `www.shieldquest.org` to it via the production app. Use the production-generated `www` CNAME and the provider-supported apex ALIAS if prescribed by Amplify. Confirm Porkbun's and Amplify's record instructions at that step. [Amplify third-party DNS](https://docs.aws.amazon.com/amplify/latest/userguide/to-add-a-custom-domain-managed-by-a-third-party-dns-provider.html) · [Porkbun DNS editing](https://kb.porkbun.com/article/68-how-to-edit-dns-records)

## Facilitators and access review

**Approval required, writes/updates a staging DynamoDB grant.** Use a short-lived operator role scoped to the staging table. Issue/revoke needs `GetItem` for authorised key families `CL#*`, `ER#*` and `F#*`, and conditional `PutItem` for `F#*`. The operator uses explicit existing classroom IDs to share access when needed. A facilitator with a valid grant may create and operate their own classes. Existing classes and exports require owner/shared scope. The grant has no balance or assessment editing permission.

From `infra/multiplayer`, verify the profile, region and table output as above. Set `ROOM_TABLE` to `LobbyTableName` and `SHIELDQUEST_FACILITATOR_FILE` to an absent file in a private, access-restricted directory. On Windows restrict its directory ACL before issuance. Run `npm run facilitator -- issue 4 [classroom IDs]` with the actual optional IDs as separate arguments. Four hours is an example covering a rehearsal plus export. Deliver the opaque token individually through the approved secret sharing channel. Keep classroom codes separate. On loss or suspected disclosure, use the private file with `npm run facilitator -- revoke`, issue a replacement, verify denial and remove the local secret, including temporary copies, in line with the incident policy. If a network failure leaves issuance uncertain, keep its file private and attempt revocation before issuing again. Authorise only the affected classroom references when restoring access.

## Retention and deletion

| Data | Staging behavior |
| --- | --- |
| Sessions and connection bindings | Ordinary resume/session TTL is about 3 hours, classroom session life follows classroom expiry. Session binding, active participation and expiry are checked at use. |
| Movement, rooms and admission | Rooms expire after 30 minutes idle or two hours maximum with a short archive window. Movement rows follow the active room horizon. Rate counters have short TTLs. Classroom/code rows have a short expiry grace for cleanup. Admission proofs and reconnect have shorter logical windows. |
| Controlled records and exports | Individual results, team reports and the export manifest expire after the classroom expiry plus the configured 7 days. Manifest and scope checks control exports. Generated CSVs live wherever the operator downloads them and require separate retention. |
| Progression, purchases and inventory | Ordinary profile/inventory and receipts persist until authorised deletion. Classroom profiles and reward receipts expire with the classroom and classroom progress cannot spend ordinary coins. Browser-local solo progress and cached data have an independent lifetime. |
| Facilitator and operational audit | Grant records expire with the credential. Room audit details share room retention. Operational/export log events expire with the 14-day logs. Gateway logs contain request ID, route and status. |

Participants use synthetic nicknames. Resume credentials, opaque ids and browser saves are credentials or pseudonyms. Each private ordinary profile follows its browser-held identity. Clearing storage, switching browser/device, or losing that identity can prevent recovery. No cross-device account recovery is available. DynamoDB TTL removes expired items asynchronously, typically within a few days. Logical expiry controls access before physical deletion. [DynamoDB TTL](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/TTL.html) · [Working with expired items](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/ttl-expired-items.html)

**Approval required, deletes test records.** Close admission, export only if required and let rooms expire. Use the [manifest-first deletion procedure](README.md#retention-deletion-and-production-limits) with a narrowly scoped operator to revoke export availability and delete the known rows, verify authorised deletion and handle separately downloaded files or any backups. Preserve the approved team/individual boundaries for a targeted request. For a wholly disposable staging dataset, remove the retained table during approved teardown. A school data-handling policy and educator/privacy review precede any real class.

## Monitoring and incident triage

Watch API Gateway `ConnectCount`, `MessageCount`, `ClientError`, `IntegrationError` and `ExecutionError`; Lambda `Errors`, `Throttles`, `Duration` and concurrency; DynamoDB `ThrottledRequests`, read/write throttle events and `TransactionConflict`. Start with service-provided metrics and staging log groups. Use access-log status by route to isolate connect and admission risk. For application-level rejects returned on WSS, record only status codes, time and aggregate counts from the synthetic runner. Use the safely categorised progression log events for reward/purchase duration, contention and failures. Audit export success with the test client's authorised CSV counts and server export event category. Keep data tracing and verbose message logging off. Never copy tokens, controlled answers, private responses, raw events or CSVs to shared diagnostics. [WebSocket metrics](https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-websocket-api-logging.html)

| Signal | What to inspect |
| --- | --- |
| Connect or admission denial | Compare exact HTTPS origin, approved public egress IP, browser WSS handshake, route status and application admission limits. Check active cohort and classroom expiry. Expected denial on the off-list probe is part of smoke testing. |
| Broad timeouts, 429s or increasing duration | Correlate the minute with Gateway, Lambda and DynamoDB metrics. Separate movement and control. Pause further admissions, check route/stage/region quotas and record P95 before considering changes. |
| Reward/purchase failures | Correlate safe progression timing/retry/failure events with DynamoDB transactions and IAM. Check owner view and idempotent receipt before retrying the same operation ID. Treat an unexpected duplicate or lost balance as a stop condition. |
| Export failures | Verify grant scope/expiry, report manifest, batch-get permissions and authorised synthetic counts. Avoid sharing exported rows for diagnosis. |

Read-only inspection uses `aws logs tail '<LobbyGatewayLogGroup>' --since 15m --region ap-southeast-1`, Lambda monitoring in the console and CloudWatch metrics for the specific stack. In Logs Insights use `fields @timestamp, route, status | stats count(*) by route, status, bin(1m)` for the Gateway group. On Lambda groups, search for `progression.committed`, `progression.transaction_retry` and `progression.transaction_failed`. Check charges separately. **Approval required** for budget configuration or paid alarms. Propose actual spend alert at USD 5, forecast at USD 10 and an operator review at USD 25. AWS Budgets notifications are delayed and do not cap spending. [AWS Budgets](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-managing-costs.html)

## Rollback and removal

**Approval required for changes.** Freeze new admission and builds. Record the expected and actual manifest, stack outputs, timestamps and incident summaries. A previous hosted artifact is usable only if it speaks the deployed backend protocol and its endpoint is the staging stack. If both tiers need rollback, evaluate schema/key additions, idempotency receipts, stage origin and chapter revision first. Deploy the previous reviewed compatible backend and verify it against representative staging data, then redeploy the matching reviewed frontend through the same release gate. Existing rooms retain their chapter revision. For incompatible changes, isolate a reviewed recovery stack/table or restore an approved backup into a separate table before reconnecting the frontend. Staging PITR is disabled by default. Earlier frontend code does not roll back stored data. If a custom hostname is involved, revert only the staging mapping and keep production DNS records intact.

**Approval required, deletes AWS or DNS resources.** After data review, remove the staging Amplify branch/app and its domain association, then only the associated staging CNAME and validation records that no other association needs. Verify the account, stack, retention and protected table name again. Disable stack termination protection with `aws cloudformation update-termination-protection --no-enable-termination-protection --stack-name ShieldQuestLobbyStaging --region ap-southeast-1`. Run `npm run cdk -- destroy ShieldQuestLobbyStaging @cdkConfig` from `infra/multiplayer`. Confirm stack removal. The table is retained with deletion protection. For explicit dataset destruction, separately approve disabling the table flag (`aws dynamodb update-table --table-name '<LobbyTableName>' --no-deletion-protection-enabled --region ap-southeast-1`), then deletion (`aws dynamodb delete-table --table-name '<LobbyTableName>' --region ap-southeast-1`). Verify its removal and review retained logs, backups, assets, domains, alerts and grants. Preserve shared CDK Toolkit resources unless separately confirmed unused and approved for removal.
