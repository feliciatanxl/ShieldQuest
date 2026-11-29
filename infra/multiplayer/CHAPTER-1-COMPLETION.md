# Chapter 1 completion

## Walkthrough

1. Open **Story Chapters → Chapter 1 → The Minimart Mystery**. Choose **Play Solo** and a difficulty, or create or join a room. In a shared room, everyone readies before the host starts. Classroom players join using their assigned classroom and team.
2. Continue through the opening and the shopkeeper’s briefing. In the Minimart, inspect the stock ledger, empty collectible display, checkout log and incident note. **Sort the case notes** in the SHIELD notebook.
3. Talk to Jun and complete **Pause with Jun**. Ask him what he saw, what he heard and how his friends pressured him. Ask the shopkeeper what the stock check confirmed. Complete **Trace the pressure**, then continue through Jun’s clarification.
4. Reconstruct the timeline from the display log through the stock check. Complete **Map the ripples** and return to Jun to **Guide Jun’s next step**. On the Evidence Board, link the display to the stock ledger and the checkout log to the incident note. Mark the missing pin as supported and the accusations as unproven.
5. Prepare the investigation report. Share verified facts privately with the shopkeeper, say that the pin is unaccounted for and leave the follow-up with staff. In cooperative play, use the shared placements and reviews to complete each activity and file the team report.
6. Continue through the ending. The shopkeeper accepts the report and explains what staff will do. Jun describes how he can pause and check what he hears before repeating it. The shop settles back into its routine and the closing title leads into the completion screen.
7. Choose **Return to Neighbourhood** to resume the main game or **Replay Chapter** to play again. Solo replay starts a fresh run at the current difficulty. Cooperative replay opens Chapter Selection, where players can start a new solo practice run or form another ordinary room. Use the classroom admission flow to rejoin an existing classroom seat.

## Chapter lifecycle

The ending is registered in the chapter definition with its cutscene ID and revision, objective and story prerequisites, mission completion event, narrative outcome, optional discovery list and return destination. Completion takes its reward policy revision from the chapter’s reward configuration. Chapter 1 uses the existing maps, sprites, dialogue portraits and Phaser cinematic stage. Players outside the Minimart receive the shared presentation at their current location while the actions in the Minimart play on the local stage.

The solo report submission freezes the investigation clock and reaches the report-filed checkpoint in the existing progress reducer. The ending takes over from the report panel. Replaying a viewed revision enables **Skip Ending**, and the same finalization runs after viewing or skipping.

In multiplayer, the report and stopped clock are committed by the lobby authority. Once the ending prerequisites are met, the authority installs an ending playback. The existing cue quorum, replay votes and reconnect protocol drive it. The last cue or unanimous replay vote commits one completion event and one summary in the same room update. Repeated cue acknowledgements and skip votes cannot reopen it. A participant who leaves gets their local controls back, and the other participants keep the same summary.

An interrupted seat keeps its place in an active ending during the configured recovery period. The returning connection confirms its scene and reads the latest cue or saved completion summary. The remaining team can progress after the seat’s recovery period expires or its roles are released. Ordinary room departure removes the player from the quorum immediately. A classroom disconnect follows the classroom recovery and facilitator policies.

## Summary and reporting

The completion screen shows the validated report, investigation duration and overtime, finished objectives and SHIELD activities, evidence including optional discoveries, and team size at the start and end. The final team size is the eligible ending roster when the completion commits. Discovery counts use the existing notebook attribution. Individual competency scores remain in their existing private history and authorized classroom reports. The summary counts SHIELD activity submissions. Each private assessment has its own competency criteria.

The completion history uses its own browser storage key per chapter and run. Solo assessments, cutscene-viewed revisions and the neighbourhood save keep their existing records. An ordinary cooperative replay gets a new run ID when its host starts a new room. A classroom team’s **Report filed** indicator and the historical team CSV still describe the accepted report, with the duration at filing. The live facilitator dashboard can show the ending and completed stages while preserving that reporting definition.

Existing rooms retain their original chapter content revision. Use a fresh room with clients on revision 2 to play the ending. Clearing browser storage removes local viewing and completion history. Classroom assessment retention follows the established server policy.

## Verification

The automated suite covers the accepted report and story prerequisites, the frozen overtime clock, ordinary room departure, unanimous eligible skip, reconnection at the opening and closing of the ending, and idempotent completion and reporting. Run the suite with `npm test --prefix infra/multiplayer`.

For the Chrome walkthrough, start the local Vite frontend as described in [Performance and load testing](PERFORMANCE.md). Run `npm run load:browser --prefix infra/multiplayer -- solo 2 3 4`. The driver uses the real game progression and local WebSockets for cooperative play. Solo uses normal movement and interaction inputs, board controls and assessment forms. Cooperative runs also verify individual and team CSVs in the facilitator UI.

| Local check | Result |
| --- | --- |
| Frontend and backend TypeScript, automated regressions | 66 tests passed |
| Production build and assessment bundle scan | 17 public text assets scanned with zero controlled form fingerprints or source maps |
| CDK | Local synthesis passed and the generated Lambda loaded with its packaged map |
| Solo Chrome | Completed two runs, advanced ending cues with Enter and Space, checked heading focus, and confirmed assessment history, replay skip and neighbourhood return |
| Two-player Chrome | Completed the classroom run, then completed a fresh ordinary run with unanimous ending skip |
| Three-player Chrome | Reconnected during a shared ending cue and completed with the original report time |
| Four-player Chrome | Played the ending across two locations, released one offline seat, and restored that seat to the completed summary |
| Layout and classroom exports | Checked desktop, 320, 375, 430 and 820 pixel layouts. Both CSVs downloaded for each classroom size and retained the accepted report and all controlled submissions |

## Files

- Chapter rules and story live in `src/chapters/completion.ts`, `minimartEnding.ts`, `definition.ts`, `minimartMystery.ts` and `progress.ts`.
- Presentation and navigation use `src/App.tsx` and the existing `ChapterSolo`, `ChapterEntry`, `MultiplayerLobby` and `CutsceneCue` components. The shared summary uses `ChapterCompletion.tsx` and `chapterCompletion.css`, and the ending HUD uses `src/styles/game.css`.
- Multiplayer view changes are in `src/multiplayer/chapterContract.ts` and `cooperation.ts`. Authority and reporting changes are in `infra/multiplayer/src/chapterStory.ts`, `chapterSession.ts` and `classroomService.ts`.
- Regression cases are in `infra/multiplayer/test/chapterShield.test.ts` and `cooperation.test.ts`. Browser verification uses `infra/multiplayer/load/browser.ts`, `gameplay.ts` and `soloBrowser.ts`. The project README links to this walkthrough.

## Phase 6B integration

The completed run carries a stable reward transaction key and a policy revision. Phase 6B uses that key when recording eligible rewards. See the [Guardian progression guide](GUARDIAN-PROGRESSION.md). The ending reuses the existing artwork.
