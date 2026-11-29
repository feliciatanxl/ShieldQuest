# ShieldQuest

**Choose Right. Protect Together.**  
*Experience the consequence. Understand the pressure. Protect someone else.*

ShieldQuest is an interactive, scenario-based youth crime-prevention game designed to help young people recognise manipulation, navigate high-pressure dilemmas, and practise stepping in safely when a peer is at risk.

Developed by **Team SecurePi** from **Nanyang Polytechnic**, ShieldQuest transforms crime-prevention education from passive memorisation into an engaging simulation where decisions carry immediate and delayed consequences.

> [!NOTE]
> **Project Notice**  
> ShieldQuest is an independent student project created by Team SecurePi. It is not an official product or service of the Singapore Police Force (SPF), the National Crime Prevention Council (NCPC), the National Youth Council (NYC), or any Government agency. All characters, organisations, phone numbers, and web domains featured in the scenarios are entirely fictional and designed solely for educational gameplay.

---

## Run the Phase 1 prototype

Use Node.js 22 or newer and run these commands from the checkout.

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite. Create an avatar and explore Sunshine Estate with WASD or the arrow keys. Hold Shift to run and press E to interact. On touch layouts, drag the bottom-left joystick to walk. Push past the dashed ring to run, or release to stop. The bottom-right action button appears when you can talk, inspect an object, or enter or leave a location.

The prototype saves your avatar, position, settings, and tutorial progress in this browser. The wardrobe, pocket guide, and area map are available from the in-game HUD. To build and verify the app, run `npm run typecheck` and `npm run build`.

Open `src/game/maps/neighbourhood.tmj` in Tiled to edit the 64×32 isometric ground and scenery footprints. Phaser draws the original scenery from the map's object types.

## Story chapters

From the title screen, choose **Play Chapters → Chapter 1 — The Minimart Mystery**. Choose **Relaxed** for elapsed time with no limit, **Normal** for 15 minutes, or **Challenge** for 10 minutes, then select **Play Solo**. **Explore Neighbourhood** opens the separate neighbourhood adventure.

Press **Continue** to advance each scene with the mouse, touch, Enter, or Space. At the end of the shopkeeper's briefing, the timer appears and the investigation and witness objectives become active. Walk to contextual prompts to inspect evidence or interview witnesses. Use **Notebook** to review sources, see open questions, and reconstruct the incident.

You can keep exploring after the timer expires. Filing the investigation report stops the clock and starts the ending. The completion screen shows the report, final time, evidence and SHIELD activities, then offers **Return to Neighbourhood** or **Replay Chapter**. An opening or ending you have already watched can be skipped on replay. The game saves completion history separately from neighbourhood progress and assessments.

Two to four players can play Chapter 1 together. The host chooses the team difficulty. Advance shared cinematics together, then split up to inspect records and talk to witnesses. Open **Team Activity** to compare assigned clues, build shared boards and submit private SHIELD responses. Discoveries appear in **Notebook**, and **Team** shows each player’s location. After a refresh, choose **Resume Room** from the same chapter picker in the same tab. See the [lobby setup](infra/multiplayer/README.md) and [Chapter 1 walkthrough](infra/multiplayer/CHAPTER-1-COMPLETION.md).

Chapter completions earn Guardian XP and Guardian Coins. Open **Menu → Guardian Profile** to see your rank, progress towards the next level, balance, chapter history and recent rewards. See the [progression and reward guide](infra/multiplayer/GUARDIAN-PROGRESSION.md).

Open **Menu → Guardian Shop** to preview, purchase and equip cosmetics. Chapter 1 remains available to replay, and the chapter picker shows coming-soon content separately. See the [shop, wardrobe and chapter access guide](infra/multiplayer/COSMETICS-AND-CHAPTER-ACCESS.md).

For supervised sessions, students can choose **Join Classroom** on the main menu, enter the facilitator’s code and select a team. Keep the same tab for reconnection. Organisers can open **Facilitator** with a server-issued credential to manage admission, monitor teams and release interrupted roles. See the [classroom operations guide](infra/multiplayer/README.md#phase-5e2-classroom-admission-and-facilitator-controls).

Classroom runs include an independent **Classroom assessment** with one submission per SHIELD competency. Solo and cooperative story activities remain available for practice. Facilitators can open **Assessment results** for classroom participation, first-attempt mastery and separate individual and team CSVs. See the [assessment and reporting guide](infra/multiplayer/README.md#phase-5e3-assessment-integrity-and-reporting).

The [staging verification report](infra/multiplayer/STAGING-VERIFICATION.md) documents the complete Chapter 1 classroom benchmarks, the Singapore cost model and device checks. The [AWS staging runbook](infra/multiplayer/STAGING-RUNBOOK.md) covers deployment, monitoring and recovery. The [school outreach runbook](infra/multiplayer/SCHOOL-RUNBOOK.md) covers facilitator operations and school-network preparation.

### Chapter 1 walkthrough

<details>
<summary>Show the evidence locations and puzzle solutions</summary>

1. Read the **stock ledger** beside the shopkeeper and inspect the **empty collectible display** from the entrance side of the centre aisle. Inspect the **checkout receipt log** on the customer side of the counter after reading the ledger. Read the **incident note** near the welcome mat after inspecting the display.
2. Open **Notebook → Evidence → Sort the case notes**. Sort the empty display as a firsthand observation, the three case documents as relevant records, the snack purchase as irrelevant on its own, and separate the rumour from the assumption. The dropped **Kopi Corner receipt** and **Auntie May’s account** are optional sources.
3. Speak to **Jun** in the shelf aisle. Pause and check the facts instead of acting on his suggestion. Speak to him again to ask when he saw the pin, what he heard, and why he felt pressured to agree. Ask the **shopkeeper** about the stock check after collecting the ledger, receipt log, and incident note. Open **Notebook → Witnesses → Trace the pressure**. Jun's friends framed loyalty as agreeing with and repeating the accusation. After submitting, close the activity to see the clarification cutscene. The clock pauses and the clarification goes into the notebook.
4. Open the notebook timeline. Order the cards **2:00 display stock entry → 2:10 snack sale → 2:15 Jun saw the pin → 2:20 empty stand noticed → 2:25 stock check**. Drag cards or select two to swap them. Check the order, then choose **Map the ripples**. Pair a direct challenge with tension and reduced safety, sharing with a wider audience and reputational harm, and private reporting with checking records and documenting follow-up.
5. Return to **Jun** to build a reply with a respectful opening, a factual alternative, and a private next step. This unlocks the evidence board. Include the **display, ledger, checkout log, and incident note**. Link the display and ledger by stock code and the checkout log and incident note by the record checked. Sort **the pin is unaccounted for** as Supported. Sort **someone near the display must have taken it** and **the rumour proves theft** as Unproven.
6. Review the board and choose **Prepare the investigation report**. Choose a private report to the shopkeeper, state what the records establish and what remains unknown, and leave the follow-up with staff. Filing the report stops the clock and leaves the case ready for its ending. An unsuccessful assessment still advances the story because the shopkeeper files the verified case with a safe follow-up. Incorrect responses give feedback and remain in the individual record.

</details>

Evidence locations, dependencies, witness answers, story gates, and puzzle rules are authored in [minimartInvestigation.ts](src/chapters/minimartInvestigation.ts). The [investigation reducer](src/chapters/investigation.ts) records stable source IDs, checks prerequisites, and keeps a copy of each puzzle's first submitted response. The notebook and puzzles share that run state. The case uses the existing maps, fixtures and avatars. A proximity glint identifies the current evidence prompt, and no additional art or audio is required.

### Chapter 1 SHIELD scoring

| Competency | Chapter scoring |
| --- | --- |
| S | Classify all displayed cards, including any applicable optional sources. At least six correct, the four core case observations and records correctly classified, and no more than one false alarm marked as a fact or relevant record. The minimum adapts the legacy observation and false-alarm rule to a five-category sort. |
| H | Choose the calm response that checks facts and avoids an unsupported confrontation or accusation. |
| I | Identify all three parts of Jun's account: friends, a loyalty test, and pressure to endorse and repeat the accusation. |
| E | At least four of six correct links, using each card once in its bank. In the legacy three-chain design, two complete chains imply a third because both banks are one-use permutations. The legacy scoring and past results retain their existing rules. |
| L | Supply all three parts of a respectful, constructive reply with a safe next action. |
| D | After a validated evidence board, select an appropriate private channel, wording that preserves uncertainty, and a safe follow-up. |

Chapter assessment content and prerequisites live in [minimartShield.ts](src/chapters/minimartShield.ts). Each valid first submission advances its story beat regardless of score. Practice attempts are numbered separately and leave the original responses and score intact. **SHIELD** shows activity status, individual results, and records from earlier local runs. Records use chapter-specific assessment IDs and random run IDs with no names. Refreshing or starting another run preserves browser-local assessment history; the investigation itself starts fresh. The final ending, rewards, and unlocking are later phases.

### Authoring a cutscene

1. Add a `CutsceneDefinition` next to the chapter content. Use a unique ID in that chapter, set its kind, and list the actions in playback order. See [the minimart opening](src/chapters/minimartOpening.ts) for a working example.
2. Add the definition to the chapter's `cutscenes` and set `openingCutscene` to the opening ID. Opening playback uses the chapter's starting Phaser location. For an investigation cutscene, configure its location, prerequisite objectives, and completion event in `investigation.midStory`.
3. Use `dialogue`, `narration` and `title` for player-advanced cues. Camera targets can be a map point, actor or hotspot. Use existing resident IDs, the player, or declare temporary extras using existing avatar presets. A `sound` action accepts an existing Phaser audio cache key and is silent when the asset is unavailable.
4. Use `story` to record a fact that can change objectives or dialogue, or `objective` to complete a specific active objective. These actions run in order even when the cutscene is skipped. Increase the cutscene's `revision` when its edit should require players to watch it again.

The opening uses the original minimart art and avatar animations. The unnamed figure is a temporary silhouette rendered from an existing avatar preset. No audio is required for this sequence.

## Explore Sunshine Minimart

Find the teal minimart beside Kopi Corner. Approach its door and press E or select **Enter Sunshine Minimart**. Inside, look for gold floor markers to inspect five clues, check the **Evidence board** from your Pack, and speak to Jun and the cashier. Follow the green mat to the **Leave Sunshine Minimart** prompt to return to the estate.

Continue restores your saved location, clues, and response to Jun. Existing Phase 1 and Phase 2 saves migrate automatically.

## Spot the Risk

Inspect all five minimart clues, then select **Begin Spot the Risk** from the objective card or Evidence Board. Each of the five clue cards pairs one verified observation with one assumption so the challenge measures both missed facts and false alarms. A pass requires identifying at least four of the five verified cues and classifying at most one assumption as verified. The total correct count covers all ten classifications. The response to Jun, XP, and coins are independent of the competency result.

Submit once to complete S and unlock **Hold Before Acting**. The saved result is available to review after continuing from the title screen.

## Hold Before Acting

After submitting Spot the Risk, select **Begin Hold Before Acting** in the objective card. Select an immediate response to Jun, review it, and confirm. Only declining calmly and suggesting normal shopping meets the safe boundary criterion. Any submitted response completes H and unlocks **Identify the Influence**. The H record is independent of the S score and the story response to Jun. Existing saves with only an S result can continue into H.

## Identify the Influence

Select **Begin Identify the Influence** after submitting H. Identify the pressure tactic and requested role in Jun’s words, then review and confirm both answers. A pass requires both parts to be correct. Any submission completes I and advances the objective to **Evaluate Consequences**. The save stores both answers and each part’s correctness in a separate I record. Existing saves with an H result can continue into I.

The challenges use immediate feedback by default. Set `VITE_SHIELD_FEEDBACK=after-post-test` at build time to delay detailed review. H and I show neutral receipts in this mode. A future post-test flow can release the review. Browser-local results and bundled answer keys are suitable for practice rather than controlled assessment.

## Evaluate Consequences

Submit Identify the Influence, then select **Begin Evaluate Consequences**. Open each slot and choose from the shuffled immediate or later consequences. Each card can be assigned only once in its category. Selecting an assigned card moves it into an empty slot or swaps it with the card already there.

A chain is correct when both links match. The proposed threshold is at least two of three correct chains. With one-use matching, two correct chains force the last chain to be correct too. The result also records the number of correct links out of six. The version and threshold live in `CONSEQUENCE_RULE`. Earlier completed E results retain their original rules and remain reviewable. E stays independent of previous assessments and Jun’s story choice. Any submission advances to **Lead the Right Choice**. Delayed feedback shows only a submission receipt.

## Lead the Right Choice

After submitting Evaluate Consequences, select **Begin Lead the Right Choice**. Pick an opening, a constructive alternative, and a positive next action for Jun. The speech bubble updates as you choose. Review your message, change any fragment if needed, then confirm.

Each criterion earns one point. The default pass threshold is all three criteria, configured in `LEAD_RULE`. Every completed submission advances to **Defend Your Community**. L saves separately from prior results and Jun’s story decision. Delayed feedback shows a neutral receipt.

## Defend Your Community

After submitting Lead the Right Choice, select **Begin Defend Your Community**. Choose who to approach, what to communicate, and what to do next. The Help Channel Builder previews your plan as you make choices. You can revise it before confirming.

The help channel, objective communication, and safe follow-up each earn one point. The default pass threshold is 3 of 3, configured in `DEFEND_RULE`. The save records D separately and keeps submitted plans read-only. Delayed feedback shows a neutral receipt. Submitting all six challenges marks the framework challenges complete and advances the objective to **Continue the Story** regardless of individual scores.

## Guardian collection

Open **Quick Menu → Guardians** to view all six characters. Each SHIELD challenge submission makes its paired Guardian available to collect. Previously submitted challenges count, and claimed Guardians are saved with the current browser checkpoint.

The six origami SVGs and challenge pairings come from Team SecurePi’s ShieldQuest V2 archive. The SVGs were rendered from `apps/web/src/world/flat/GuardianIcon.tsx` using the original Guardian palette and registry. The archive’s MIT notice ships with the artwork in [public/assets/guardians/LICENSE.txt](public/assets/guardians/LICENSE.txt).

## Escape Room Adventure

Visit **The Mysterious House** on the east side of Sunshine Estate and choose **Play Solo**. Explore the living room, study, kitchen and entrance hall. Inspect gold floor markers with **E** or the touch prompt and reopen your finds from **House Inventory**.

**The Missing Evidence** is a supervised fictional mystery. Reconstruct the letter, decipher the study bookshelf, unlock the drawer, and order the incident timeline. Finish reviewing the evidence board, then follow the code shown above the keypad to open the safe and recover the exit key. Each stage offers up to three optional hints.

House progress and completion are saved in the browser. The completion screen provides evidence review, replay, and return to the neighbourhood. The quick menu also lets players leave an unfinished run and resume later.

When the WebSocket endpoint is configured, two players can create or join a private room at the house entrance. The multiplayer session screen confirms a shared start while co-op gameplay is in development. See the [multiplayer guide](infra/multiplayer/README.md) for local testing and AWS deployment.

The monorepo setup and API descriptions below refer to earlier repository history.

---

## Contents

- [Run the Phase 1 prototype](#run-the-phase-1-prototype)
- [Project Overview](#project-overview)
- [The Problem](#the-problem)
- [Core USP](#core-usp)
- [How the Game Works](#how-the-game-works)
- [Core Features](#core-features)
- [The Six Guardians](#the-six-guardians)
- [The S.H.I.E.L.D. Framework](#the-shield-framework)
- [Technology and Architecture](#technology-and-architecture)
- [Development Roadmap](#development-roadmap)
- [Development Setup](#development-setup)
- [Prototypes and Demonstrations](#prototypes-and-demonstrations)
- [Contributing, Security and Licence](#contributing-security-and-licence)

---

## Project Overview

Most young people understand intellectually that scams, theft, and unlawful online activities are wrong. However, real-life lapses often happen in social, high-pressure moments—such as when friends offer a dare, an urgent message demands immediate action, or an online offer promises quick financial reward.

ShieldQuest provides a safe digital sandbox where players can encounter these pressures, explore the grey areas of digital and social influence, and practise making responsible choices before facing similar risks in real life.

---

## The Problem

Traditional crime-prevention awareness often relies on static posters, lectures, and informational talks. While useful for imparting basic facts, passive instruction struggles to prepare youths for high-pressure situations:

- **Urgency and Coercion:** Scammers and manipulators use manufactured panic, artificial scarcity, or authority intimidation to force quick decisions.
- **Peer Dynamics:** Youths often encounter risky situations through friends, classmates, or gaming groups, where refusing can feel socially awkward or confrontational.
- **Self-Effected Action:** Modern cyber-enabled crimes and scams frequently manipulate the victim into performing the transaction or sharing credentials voluntarily.
- **Delayed Visibility:** Dangerous choices rarely announce their full fallout immediately; consequences often unfold over time, long after the initial reward.

ShieldQuest addresses this gap by making the decision itself the learning mechanic.

---

## Core USP

ShieldQuest is built around a distinct educational principle:

> **Experience the consequence. Understand the pressure. Protect someone else.**

Three core gameplay mechanics bring this approach to life:

### 1. Delayed Consequence Engine
In real-world scams and offences, risky actions frequently produce immediate perks (such as fast cash or peer validation), while the fallout (frozen accounts, police investigations, or damaged trust) surfaces later. The **Delayed Consequence Engine** simulates this latency: short-term gains can trigger unexpected complications in subsequent stages, teaching players that immediate reward does not equal safety.

### 2. Peer Shield Mode
Crime prevention is not just about personal self-defence; it is about community resilience. In **Peer Shield Mode**, players step into situations where an in-game friend or squad mate is on the verge of making an unsafe decision. Players practise supportive, non-confrontational intervention strategies to steer their peer out of harm's way without escalating conflict.

### 3. Think–Vote–Explain
In group or squad play, members encounter ambiguous evidence, cast private individual votes, and view the aggregated squad distribution without revealing who voted for what. Squads then deliberate differing viewpoints, unpack manipulation tactics together, and reach consensus on a safer path forward.

---

## How the Game Works

The core gameplay loop is structured around a multi-stage investigative flow:

```
┌─────────────────┐     ┌─────────────────┐     ┌───────────────────────┐
│ 1. Enter Board  │ ──> │ 2. Investigate  │ ──> │ 3. Think-Vote-Explain │
│  Select Mission │     │ Evidence Clues  │     │  Squad Deliberation   │
└─────────────────┘     └─────────────────┘     └───────────────────────┘
                                                           │
                                                           ▼
┌─────────────────┐     ┌─────────────────┐     ┌───────────────────────┐
│ 6. Peer Shield  │ <── │ 5. Consequences │ <── │   4. Make Decision    │
│ Protect a Friend│     │Immediate+Delayed│     │   Action Selection    │
└─────────────────┘     └─────────────────┘     └───────────────────────┘
```

1. **Enter City Board:** The player navigates an urban district map and selects an active mission hotspot.
2. **Investigate Scenario:** The player reviews interactive evidence, such as chat logs, fake transaction slips, social media profiles, and permission requests.
3. **Think–Vote–Explain:** In squad play, members independently review clues, submit private choices, and discuss the revealed aggregate distribution.
4. **Make Decision:** The player commits to an action from multi-branching choices under simulated constraints.
5. **Experience Consequences:** The game reveals immediate feedback followed by second-order consequences that alter district trust and player security over time.
6. **Peer Shield & Progression:** Players apply their insights to protect a friend facing an escalating risk, earning skill-based Guardian progress.

---

## Core Features

- **Interactive City Board:** An urban map with distinct districts (School Street, Retail District, Digi-District, Community Hub) representing common settings where youths encounter risks.
- **Branching Scenarios:** Non-linear storylines with realistic dilemmas, ambiguous evidence, and multiple outcome paths.
- **Delayed Consequence Simulation:** Dynamic state tracking where decisions produce cascading effects across multi-turn gameplay.
- **Peer Shield Challenges:** Dedicated bystander scenarios requiring supportive, non-confrontational peer redirection.
- **Think–Vote–Explain Mechanics:** Facilitated squad voting system featuring secret individual ballots and anonymised aggregate displays.
- **The Six Guardians:** An achievement and skill system where characters are unlocked through demonstrated protective reasoning, never random chance or loot boxes.
- **Scenario Management Portal:** Planned administrative tools for educators to browse, configure, and schedule mission playlists.
- **Youth-Created Mission Review:** A templated scenario-authoring pipeline allowing youth ideas to be reviewed and approved by moderators before entering gameplay.
- **Accessible Design:** Planned support for high-contrast palettes, scalable typography, keyboard navigation, and lightweight performance on low-spec mobile devices.
- **Offline Companion Activities:** Complementary offline materials (cards and printable scenario boards) to support low-tech or classroom settings.

---

## The Six Guardians

Guardians represent core crime-prevention competencies. Each Guardian embodies a distinct protective skill and provides in-game tools to assist players during investigations:

| Guardian | Discipline | In-Game Role | Reinforced Behaviour |
|---|---|---|---|
| **VeriFox** | **Verification** | Validates claims against trusted sources; checks URLs and identities. | Pause and verify information through trusted channels before taking action. |
| **Echo** | **Consultation** | Prompts consultation with friends, teachers, or trusted adults. | Overcome hesitation or embarrassment; seek advice when things seem unusual. |
| **Beacon** | **Reporting** | Identifies confidential, official reporting channels and escalation paths. | Know when, how, and where to report suspicious activity safely. |
| **Shieldfin** | **Peer Protection** | Deploys calm refusal responses and shields peers from social pressure. | Resist dares, coercion, and manipulation from friends or acquaintances. |
| **Cluepaw** | **Situational Awareness** | Highlights subtle inconsistencies and overlooked details in evidence. | Pay attention to context, fine print, and anomalies in digital communication. |
| **ByteBuddy** | **Digital Hygiene** | Inspects app permissions, credential requests, and multi-factor security. | Protect personal logins, passwords, Singpass credentials, and device access. |

---

## The S.H.I.E.L.D. Framework

ShieldQuest structures its learning outcomes around the transferable **S.H.I.E.L.D.** behavioural model. Rather than teaching narrow scam scripts that quickly become outdated, the framework instils a repeatable habit of mind:

- **S — Spot the Risk:** Recognise subtle warning signs, suspicious requests, and unusual pressure.
- **H — Hold Before Acting:** Pause before reacting to artificial urgency, excitement, or fear.
- **I — Identify the Influence:** Recognise the manipulation levers being used (e.g. social proof, authority, scarcity, or dares).
- **E — Evaluate the Consequences:** Look beyond short-term perks and anticipate delayed personal, social, and legal liabilities.
- **L — Lead the Right Choice:** Choose a safe, proportionate, and lawful response for oneself.
- **D — Defend Your Community:** Support and protect friends through positive bystander intervention and safe escalation.

The platform aims to evaluate these six skills independently, ensuring that each behavioural competency is supported by distinct scenario challenges.

---

## Technology and Architecture

The planned rebuild of ShieldQuest is structured as a modern, privacy-first **Progressive Web Application (PWA)**:

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                             CLIENT LAYER (PWA)                              │
│                                                                             │
│   ┌───────────────────────────┐           ┌─────────────────────────────┐   │
│   │   Mobile-First Player     │           │   Facilitator / Educator    │   │
│   │   Experience (PWA)        │           │   Dashboard (Web Console)   │   │
│   └─────────────┬─────────────┘           └──────────────┬──────────────┘   │
└─────────────────┼────────────────────────────────────────┼──────────────────┘
                  │                                        │
                  ▼                                        ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                          APPLICATION & API SERVICES                         │
│                                                                             │
│   ┌───────────────────────────┐           ┌─────────────────────────────┐   │
│   │  Scenario & Branching     │           │  Anonymous Squad Voting &   │   │
│   │  Consequence Engine       │           │  Session Synchronisation    │   │
│   └─────────────┬─────────────┘           └──────────────┬──────────────┘   │
└─────────────────┼────────────────────────────────────────┼──────────────────┘
                  │                                        │
                  ▼                                        ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                            DATA & STORAGE LAYER                             │
│                                                                             │
│   ┌───────────────────────────┐           ┌─────────────────────────────┐   │
│   │  Reviewed Scenario DB     │           │  Temporary Room State &     │   │
│   │  (Structured JSON)        │           │  Anonymised Telemetry       │   │
│   └───────────────────────────┘           └─────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Architectural Principles

- **Mobile-First Accessibility:** Fast loading, responsive layout, and touch-friendly interaction targets (at least 48 px) tailored for student smartphones.
- **Data Minimisation Goal:** Designed to avoid collecting unnecessary personal data (no names, phone numbers, national IDs, or emails required for basic gameplay).
- **Lightweight Session Management:** Aiming for temporary room codes for squad synchronisation, keeping group play decoupled from permanent player accounts.
- **Resilient Delivery:** Service-worker caching for assets and scenario payloads to enable smooth operation on low-bandwidth school or community networks.

---

## Development Roadmap

The project's planned software evolution follows six core milestones:

```
[Phase 1] Requirements & Prototype Review
    │
    ▼
[Phase 2] Core Gameplay Engine (Board, Decisions, Consequence State)
    │
    ▼
[Phase 3] Guardians & Scenario Library Expansion
    │
    ▼
[Phase 4] Facilitator Console & Content Moderation Tools
    │
    ▼
[Phase 5] Accessibility, Performance & Usability Refinement
    │
    ▼
[Phase 6] Production Packaging & Deployment
```

1. **Phase 1: Requirements & Prototype Review** — Review earlier exploratory codebases, consolidate scenario schemas, and define core technical specifications.
2. **Phase 2: Core Gameplay Engine** — Build the district board navigation, branching decision logic, Delayed Consequence state engine, and local squad voting.
3. **Phase 3: Guardians & Scenario System** — Implement Guardian skill progression, tool abilities, and a broader library of vetted scenarios.
4. **Phase 4: Facilitator Console & Moderation** — Develop educator room controls, live aggregate vote displays, and the scenario submission pipeline.
5. **Phase 5: Accessibility & Refinement** — Execute WCAG 2.1 AA audits, optimize mobile rendering performance, and conduct usability testing.
6. **Phase 6: Production Packaging** — Prepare deployment pipelines, containerisation, documentation, and facilitator guides.

---

## Repository Architecture

ShieldQuest is organized as an npm workspaces monorepo:

```
ShieldQuest/
├── apps/
│   ├── web/                     # React + TypeScript + Vite + Tailwind CSS public frontend
│   │   ├── src/
│   │   │   ├── components/      # UI components (Navbar, Footer, HeroIllustration, DistrictMap, etc.)
│   │   │   ├── pages/           # Public pages (Home, About, HowItWorks, Guardians, World, Faq, NotFound)
│   │   │   ├── layouts/         # RootLayout (skip link, sticky navbar, main, footer)
│   │   │   ├── services/        # API client with resilient bundled fallback
│   │   │   ├── styles/          # Tailwind CSS styles and custom game design tokens
│   │   │   └── tests/           # Component and routing tests with Vitest & RTL
│   │   └── package.json
│   └── api/                     # Node.js + TypeScript + Express backend service
│       ├── src/
│       │   ├── config/          # Environment configuration
│       │   ├── data/            # Canonical public fixtures
│       │   ├── middleware/      # Error handler and security policies
│       │   ├── routes/          # Health and public API endpoints
│       │   ├── app.ts           # Express application setup
│       │   └── server.ts        # Server listener
│       ├── tests/               # API endpoint tests with Vitest & Supertest
│       └── package.json
├── packages/
│   └── shared/                  # Shared TypeScript types, interfaces, and constants
│       ├── src/                 # Guardians, Districts, S.H.I.E.L.D. framework, Scenarios
│       └── package.json
├── docs/                        # Architectural and development documentation
├── package.json                 # Root monorepo workspace scripts
└── README.md
```

---

## Development Setup

### Prerequisites

- **Node.js:** `>= 20.0.0` (Tested on Node.js v24)
- **npm:** `>= 10.0.0`

### Installation

Clone the repository and install all workspace dependencies from the root:

```bash
npm install
```

### Environment Configuration

By default, the application runs out of the box with sensible development defaults. You can customize them using environment variables:

#### API Service (`apps/api/.env`)
- `PORT` — Port number for the API server (Default: `4000`)
- `NODE_ENV` — `development` | `production` | `test` (Default: `development`)
- `ALLOWED_ORIGINS` — Comma-separated list of allowed CORS origins (Default: `http://localhost:5173,http://localhost:3000`)

#### Frontend Web (`apps/web/.env`)
- `VITE_API_URL` — Base URL of the API server (Default: `/api` via Vite development proxy)

### Development Commands

Run the frontend and backend in development mode:

```bash
# Start the Vite React development server (http://localhost:5173)
npm run dev:web

# Start the Node.js + Express API server with hot reloading (http://localhost:4000)
npm run dev:api
```

### Production Build

Build all packages and applications for production:

```bash
npm run build
```

Or build individual workspaces:
```bash
npm run build:shared   # Compiles shared types and constants
npm run build:api      # Compiles Express TypeScript backend into dist/
npm run build:web      # Compiles Vite production bundle into dist/
```

### Running Tests and Quality Checks

```bash
# Run all tests across web and API
npm run test

# Run API tests only
npm run test:api

# Run Web component tests only
npm run test:web

# TypeScript strict type checking across all workspaces
npm run typecheck
```

---

## Backend API Endpoints

The Phase 1 API provides typed public metadata endpoints:

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/health` | Service health status, uptime, and timestamp |
| `GET` | `/api/public/site` | Public project metadata and disclaimers |
| `GET` | `/api/public/districts` | List of all four City Board districts |
| `GET` | `/api/public/districts/:id` | Detailed dossier for a single district |
| `GET` | `/api/public/guardians` | Profiles of all six protective skill Guardians |
| `GET` | `/api/public/guardians/:id` | Profile of an individual Guardian |
| `GET` | `/api/public/framework` | Six stages of the S.H.I.E.L.D. behavioural framework |
| `GET` | `/api/public/teaser` | Public interactive consequence preview scenarios |

---

## Current Public Website Functionality (Phase 1)

The public website serves as the introductory gateway to the world of ShieldQuest:

- **Home (`/`):** Cinematic hero section with interactive City Board waypoints, introduction to the game, three pillars (Explore, Decide, Protect), an interactive Delayed Consequence Engine demonstration, district previews, Guardian previews, and squad play introduction.
- **About (`/about`):** Details the youth crime-prevention problem, the limits of passive lectures, educational objectives, and an interactive breakdown of the 6-step **S.H.I.E.L.D.** framework.
- **How It Works (`/how-it-works`):** Explains the intended 6-phase player journey and details the **Think–Vote–Explain** anonymous squad deliberation ritual.
- **The World (`/world`):** Explores the 4 urban districts (School Street, Retail District, Digi-District, Community Hub) with an interactive dossier and an accessible list-view alternative.
- **Guardians (`/guardians`):** Complete gallery of the six skill-based Guardians (VeriFox, Echo, Beacon, Shieldfin, Cluepaw, ByteBuddy) with discipline filtering.
- **FAQ (`/faq`):** Searchable and filterable accordion answering core questions about target audiences, privacy policies, data minimisation, and official emergency reporting helplines.
- **Custom 404 (`*`):** Themed recovery page with navigation back to the City Board.
- **Accessibility:** Targeted WCAG 2.2 Level AA compliance, high contrast palettes, visible focus indicators, skip-to-content navigation, screen-reader headings, and respect for `prefers-reduced-motion`.

---

## Prototypes and Demonstrations

Earlier iterations and design references developed during the concept phase:

- **Competition Prototype:** [feliciatanxl/SecurePi_SPF](https://github.com/feliciatanxl/SecurePi_SPF)  
  *Next.js front-end demonstrator built for competition concept presentation.*
- **Prototype V1:** [feliciatanxl/ShieldQuest-V1](https://github.com/feliciatanxl/ShieldQuest-V1)  
  *First-generation architectural test evaluating SVG district maps, Guardian assets, and early scenario flow.*
- **Prototype V2 (Railway):** [feliciatanxl/ShieldQuest-V2](https://github.com/feliciatanxl/ShieldQuest-V2)  
  *Second-generation prototype exploring dynamic multiplayer room states and squad voting mechanics.*
- **Visual Demo:** [shieldquest-sigma.vercel.app](https://shieldquest-sigma.vercel.app/)  
  *Early static web demonstrator showcasing initial UI styling and screen flow.*

*(These links represent historical proofs of concept and design references; they do not represent the final production codebase.)*

---

## Contributing, Security and Licence

- **[CONTRIBUTING.md](CONTRIBUTING.md)** — Workflow, branching, coding conventions, and scenario review guidelines.
- **[SECURITY.md](SECURITY.md)** — Security policies, vulnerability reporting channels, and privacy architecture.
- **[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)** — Standards for respectful, youth-safe project collaboration.
- **[LICENSE](LICENSE)** — Proprietary licence terms; all rights reserved by Team SecurePi.

---

*ShieldQuest is developed by Team SecurePi (Nanyang Polytechnic, Singapore). Copyright © 2026 Team SecurePi. All rights reserved.*
