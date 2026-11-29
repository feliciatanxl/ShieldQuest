# School outreach runbook

Use the [AWS staging runbook](STAGING-RUNBOOK.md) and [staging verification matrix](STAGING-VERIFICATION.md) for the synthetic rehearsal before school use.

## Before the session

1. Use an approved school deployment in the intended AWS account and region. Confirm the frontend build, a working check on the exact HTTPS origin, and a real browser connection to its WSS endpoint. Keep staging and any school data in separate stacks and tables.
2. Test on the school’s actual network, including its shared public IP and mobile Wi-Fi. Confirm its filtering allows the WSS endpoint. Rehearse on the target browsers, phones and tablets. Check portrait and landscape, audio settings, and the recovery window.
3. Issue individual facilitator credentials and check expiry against the session and export window. Keep credentials private. Confirm the classroom size, difficulty and assessment policy. Share the classroom code with the intended group.
4. Create the classroom and prepare the joining instructions. Verify authorised operational and reporting access, the configured retention period and the approved location for CSVs.
5. Agree who watches each classroom and AWS dashboards. Before admitting a real class, record the rehearsal’s connection success, action P95 and errors, and confirm the escalation owner.

## During the session

1. Open admission and project **Show join screen**. Ask students to choose **Join Classroom**, select the intended team and keep the same tab. Track admitted and connected counts separately. Close admission when the planned cohort has joined.
2. Use **Teams** and **Inspect Team** to check readiness, scenes, progress and disconnected seats. Check the network and recovery status before creating another seat. The recovery window starts when the server sees the disconnection.
3. Release roles for an eligible unavailable participant. Confirm the remaining team has picked up the responsibilities. Preserve the original seat when the student can still reconnect.
4. Monitor connection rejections, Lambda errors and throttles, DynamoDB conflicts and capacity, interrupted seats, and rooms that remain at the same progression stage.
5. Keep individual assessment work separate from group discussion. Follow the organiser’s reviewed assessment instructions and minimise exposure of reports on classroom displays.

| Symptom | Check and action |
| --- | --- |
| Students cannot connect | Confirm the exact HTTPS origin and WSS endpoint. Try one browser on the school network, then compare Gateway connect status and Lambda errors. Slow arrivals if the shared-IP or route budgets are hit. |
| Classroom opens but a team is unavailable | Check admission, classroom and team caps, and whether that team has started. Review the dashboard before directing students elsewhere. |
| A student returns to the title | Reopen **Join Classroom** in the original tab and use the original code. Check the recovery deadline and avoid allocating a duplicate seat. |
| Several rooms appear stuck | Check cutscene acknowledgements and readiness first. Review sampled BUSY or THROTTLED actions and DynamoDB conflicts if the issue spans teams. |
| Exports fail | Re-authenticate with an active credential scoped to the class. Check the retention deadline, classroom ID and facilitator export logs. For an active cohort, retry after submissions settle. |

## After the session

1. Close admission and confirm which teams filed reports. Record interruptions and usability observations without including private responses or credentials.
2. After active work is complete, download the authorised individual and team CSVs. Use the approved location and access controls. Check that missing submissions remain missing before using a summary.
3. End the classroom. Apply the configured retention and deletion policy to service records and exported copies. Follow the documented manifest-first procedure for authorised early deletion.
4. Record the deployed version, browsers, devices, session size, measured rates and notable errors. Review the agreed escalation thresholds before scheduling another class.

## Readiness gates

| Area | Required evidence |
| --- | --- |
| Implemented and locally verified | Scoped admission, cooperative gameplay, recovery and handoff, controlled grading, durable exports, logical expiry and local cleanup. See the Phase 5E.4 verification log for measurements and regressions. |
| Approved AWS staging | Deploy after approval. Check IAM transactions and callbacks, origin and TLS, regional and stage limits, concurrency, latency, access logs and TTL. Run a sustained 40-player rehearsal and a simultaneous reconnect drill. Resolve sustained default-route throttling before using the class. |
| Physical devices and school network | Verify actual school Wi-Fi, public NAT, browser support, orientation, touch movement, backgrounding and low-memory recovery. Browser emulation is one part of this evidence. |
| Educator review | Review controlled form wording, thresholds and intended use. Validate the instrument before drawing educational conclusions. |
| Privacy and operations review | Approve retention, deletion, pseudonym handling, staff credentials, download storage and incident response. |
| School playtesting | Rehearse with school staff. Confirm pacing, student instructions, group formation and facilitator workload. |
