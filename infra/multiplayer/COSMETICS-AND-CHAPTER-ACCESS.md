# Chapter access and Guardian cosmetics

## Architecture audit

The chapter registry separates definitions from per-run progress. Released entries now describe their prerequisites and supported modes. The display catalogue also carries preview entries. Chapter runs, difficulty, timers, reward policy and classroom reporting retain their existing lifecycles.

The same 32×40 pixel canvas renderer draws avatar portraits and Phaser textures. It selects a facing and walk frame before composing the hair, clothing and accessory layers. Local and remote player actors call this renderer. The new catalogue uses three procedural layers drawn in the repository’s pixel-art code. The collectible Guardian SVGs remain collection art.

## Chapter access

Chapter 1 is available in solo, ordinary multiplayer and classrooms. Completed chapters remain replayable. Future released chapters can list one or more prerequisites. The ordinary lobby checks each host and guest against their server-side completion history, records the chapter revision at creation and checks it again at join and start. A supervised classroom uses the facilitator’s selected released chapter without requiring earlier student completions. Admission and start check the supported classroom mode and revision.

Chapter 2 appears as **Coming soon** with provisional display metadata and Chapter 1 as its prerequisite. Only released content can start a run. Completion determines ordinary access independently of XP, coins, equipment, remaining time or assessment results.

Solo availability also recognizes Phase 6A solo completion history on the device. Ordinary multiplayer uses authoritative Phase 6B or later profile records. The online label in the chapter picker uses the last browser snapshot, while the lobby resolves the current result.

## Catalogue

| Cosmetic | Slot | Guardian Coins | Artwork |
| --- | --- | ---: | --- |
| Neighbourhood Cap | Headwear | 40 | Sea-green pixel layer with gold trim |
| Trail Satchel | Accessory | 80 | Plum variant of the existing satchel layer |
| Guardian Jacket | Top | 150 | Indigo top variant with gold piping |

All three items work with the standard avatar in all four directions and walk frames. The cap covers the bun while equipped. The satchel takes the accessory slot. Removing equipment restores the chosen free details. An ordinary first completion earns 80 coins, enough for the cap or satchel. Explorer hats, distinct backpacks and badges remain artwork concepts for a later catalogue.

## Purchase and equipment

1. Open **Menu → Guardian Shop**, or open the shop through **Guardian Profile**. Select the solo or ordinary multiplayer wallet and preview an item.
2. Select **Buy for … coins**, then **Confirm purchase**. The shop shows the committed result. Available, owned, equipped, insufficient balance and locked items have distinct labels.
3. Open **Wardrobe** to review owned entries and slots, then select **Equip item** or **Unequip item**. **Restore default appearance** clears the paid slots. The free Wardrobe continues to edit the base character independently.
4. The solo neighbourhood shows the equipped appearance immediately. Ordinary multiplayer snapshots equipment on room creation and admission. Players change their ordinary loadout from the neighbourhood for their next room. Validated equipped IDs persist through scene changes and reconnects in the current room.

The versioned inventory is part of the progression profile. Each ownership entry records its acquisition time and transaction ID. Optional inventory fields initialize on first use. Existing XP, coin balances, completion counts, neighbourhood saves and assessment data retain their storage. Older catalogue entries that are removed stay in acquisition records and are omitted from rendering. Each slot accepts one owned, compatible item.

Solo writes the profile update and its receipt in one IndexedDB transaction. Ordinary multiplayer uses the existing anonymous device credential. It sends an item ID and stable request ID. The server looks up the price and conditionally writes the profile and purchase receipt together. The profile revision protects the balance against concurrent purchases. Repeating a request returns the original receipt, and the browser saves an unacknowledged request for recovery. Classroom seats can browse previews, with classroom coins and profile records scoped to their existing seat.

Peers receive only the validated equipped IDs. The existing renderer draws them, and movement messages, collision, puzzle access, timing and assessment scoring use their existing data.

## Verification and performance

The existing lobby table uses the Guardian profile and receipt prefixes for purchases. A purchase reads the profile and receipt after authentication, then conditionally puts both records together. Equipment updates write one profile. Chapter rooms look up the private profile when admitting a player. Movement performs zero additional cosmetic database operations.

The regression suite covers availability, prerequisites, replay, unreleased content, migration, price validation, duplicate and concurrent purchases, loadout validation, classroom isolation and avatar drawing. The real Chrome walkthrough earns rewards through Chapter 1, confirms purchases in the UI and interrupts receipt delivery after commitment. It also checks narrow layouts and classroom CSVs.

Use the local Vite setup in [Performance and load testing](PERFORMANCE.md), then run **npm run load:browser --prefix infra/multiplayer -- solo 2 4**. Run **picker** for the focused touch check. For the restart check, set **SHIELDQUEST_BROWSER_PROFILE** to an unused temporary directory, run **solo**, then run **solo-resume** in a separate Chrome process with the same test profile.

| Local check | Observed result |
| --- | --- |
| Automated checks | All 76 tests passed. Frontend and backend TypeScript, production build, assessment bundle inspection and local CDK synthesis passed. The synthesized handler loaded its packaged map. |
| Solo purchase and restart | A legitimate first completion left 320 coins. Buying the cap left 280. The cap rendered in the neighbourhood and remained owned and equipped after refresh and a full Chrome restart. A legitimate replay brought the balance to 300. |
| Ordinary multiplayer | A legitimate two-player run earned 80 coins per player. A purchase reply was dropped after a cap purchase committed. Reconnecting recovered the original receipt and the 40-coin balance. A new room shared only the equipped ID, and the reconnected peer’s Phaser canvas drew the equipped texture. |
| Chapter picker and mobile | Chapter 1 showed Play Solo, completed history supported replay, and Chapter 2 showed Coming soon. Touch previews and the chapter picker, shop and wardrobe fit 320, 375 and 430 px viewports. |
| Classroom reporting | Two- and four-player classrooms kept account-free admission and catalogue previews. The facilitator downloaded both CSVs for each class with all 36 controlled submissions and both filed reports. |
| Purchase measurements | The local in-memory commit took 0.29 ms and wrote two records. The initial purchase, reconnect retry and deliberate duplicate read the receipt three times and produced one charge. Browser recovery took 296 ms in that run. The inventory object was 188 bytes, its full private response was 1,094 bytes, and the equipped metadata was 32 bytes. |
| Frontend impact | The lazy shop chunk is 6.35 kB of JavaScript and 1.37 kB of CSS before gzip. The main entry grew about 20.7 kB before gzip from Phase 6B, and the Phaser chunk stayed about 1.51 MB. Cosmetics add zero image or sprite downloads. The scan found zero controlled-form fingerprints in 18 public text assets. |

## Files

- Chapter rules and catalogue use **src/chapters/availability.ts**, **registry.ts**, **definition.ts**, **minimartMystery.ts**, **completion.ts**, **rewards.ts** and **cosmetics.ts**.
- The UI uses **src/App.tsx**, **src/styles/game.css**, and the **GuardianShop**, **GuardianProgress**, **ChapterSelection**, **ChapterEntry**, **QuickMenu**, **ClassroomEntry**, **FacilitatorDashboard** and **GameCanvas** components, plus **guardianShop.css**.
- Avatar drawing and persistence use **src/state/avatar.ts**, **guardianStorage.ts** and **src/game/avatarArt.ts**. Client messages use **src/multiplayer/client.ts**, **protocol.ts** and **classroom.ts**.
- Backend changes use **infra/multiplayer/src/progression.ts**, **service.ts**, **model.ts**, **classroomProtocol.ts** and **classroomService.ts**. Tests use **infra/multiplayer/test/cosmetics.test.ts**, **load/browser.ts** and **load/soloBrowser.ts**.

## Phase 7 deployment readiness

- Deploy matching frontend and lobby revisions together.
- Verify production WSS origins, TLS, throttling, table retention and rollback access before a pilot.
- Measure DynamoDB latency and capacity during classroom bursts, including interrupted receipts and concurrent profile writes.
- Verify the production bundle scan, facilitator audit logs and both CSV downloads on a school network.
- Plan identity recovery separately if cross-device ownership is introduced. Current ownership is browser-specific and classroom records retain their established expiry policy.
- Verify future artwork in all directions before listing it. Release Chapter 2 after its gameplay and content revision are ready.
