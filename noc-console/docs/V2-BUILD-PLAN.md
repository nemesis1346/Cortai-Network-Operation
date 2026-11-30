# v2 build plan

Breaking the rest of the approved v2 deviations into parts, same granularity as phase 1 (scaffold →
lanes+queue → camera ribbon+activity → estate tree+watch list → modals → voice strip): each part is one
region, cohesive enough to build, typecheck, test and verify live on its own before moving to the next.

Order follows dependency, not the deviations table's order: the Lane Workspace is the architectural
pivot everything else hangs off — the right rail's content, what "focused" even means, and where the
Comms Dock sits all follow from it. Building the peripheral regions first would mean redoing them once
the center exists.

| # | Part | Replaces | Depends on | Status |
|---|---|---|---|---|
| 1 | **Lane Workspace** — one focused lane fills the centre; watch (video, evidence, timeline) \| decide (risk factors, ladder, deterrents, note, close) as two columns inside it. | `Lanes.tsx`/`Lane.tsx`'s 1/2/2+mini grid | — | **Done**, 6 Oct |
| 2 | **Lane Cards** — peripheral lanes as right-rail cards: live sub-stream, unattended meter (notice 30s / warning 45s / alarm 60s), escalation bar, A/B/C to focus. | `PeripheralLanes.tsx`'s minimal stub rows | Part 1 | **Done**, 7 Oct |
| 3 | **Estate tree + queue adjustments** — status-dot totals (Live/Motion/Fault/Offline) replacing the camera ribbon; queue's `All`/`P1–P2` filter. | `CameraRibbon.tsx` (ribbon strip + fault list) | — (independent of 1–2) | **Done**, 9 Oct |
| 4 | **Camera wall** — status tabs, stays open while incidents are open; a tile opens a camera view or the lane that owns it. | the wall-overlay half of `CameraRibbon.tsx` | Part 3 | **Done**, 12 Oct |
| 5 | **Comms Dock** — mic binding, waveform, "Move mic here (M)" inside the focused lane; transcript becomes a lane tab. | `VoiceStrip.tsx` | Part 1 | **Done**, 13 Oct |
| 6 | **Named ladder + closeout fit** — Talk-down/Siren/Keyholder/Dispatch stage names; Dispatch requires explicit confirm, shown dimmed for P3/P4; closeout adapted to the new layout. | stage names in `domain/constants.ts`; `CloseoutModal.tsx` positioning | Part 1 | **Done**, 14 Oct — Halt/Resume landed in Part 1, ahead of schedule |
| 7 | **New-in-v2 screens** — History (sealed records), Shift report, camera view without an incident, Settings, Help (F1), sign-in/lock/connection-lost, command palette (⌘K). Purely additive, nothing existing to replace. | — | Parts 1–6 for cross-links (e.g. History reachable from a closed lane) | 5 of 7 sub-parts shipped, 20 Oct; the last 2 split out as Parts 8–9 below once Yassine unblocked them, 3 Nov |
| 8 | **Sign-in, lock screen, connection lost** — email-code (OTP) sign-in replacing the password step, desk selector, error states, idle lock, connection-lost banner with reconnect. | — (new, nothing in phase 1 gated sign-in) | — | **Done**, 6 Nov. |
| 9 | **Record and History** — sealed Record (report content + next-steps queue, ledger, transcript, evidence), immutable after close; History list (columns, filters, sort, empty state); replaces `ReportModal`. | `ReportModal` (Modal O5) | Part 8 not required, but ordered after it per Yassine's list | **Done**, 10 Nov. |
| 10 | **Backend contract** — `LaneState` transition table, take-next/raise-incident request/response + emitted events, full `ServerEvent` list for the real socket. Docs only, no code. | — | Clearest once Parts 8–9's events exist | **Done**, 10 Nov — `docs/API-CONTRACT.md` §15–§17. |

### Part 7 sub-parts

| Screen | Status |
|---|---|
| Camera view without an incident (CameraWorkspace) | **Done**, 15 Oct |
| Shift report | **Done**, 16 Oct |
| Settings (theme/typeface) | **Done**, 16 Oct |
| Command palette (⌘K) | **Done**, 16 Oct |
| Help (F1) | **Done**, 20 Oct |
| History (sealed records) | Moved to **Part 9** above, 3 Nov — unblocked, no longer tracked here |
| Sign-in / lock / connection-lost | Moved to **Part 8** above, 3 Nov — unblocked, no longer tracked here |

## Part 1 notes

**Judgment calls made, not a direct spec read** — worth checking with Oleg if they come up:
- ~~Evidence and timeline are stacked in the watch column rather than tabbed.~~ **Resolved in Part 5**:
  Timeline and Transcript are now tabs; Evidence stays always-visible (compact, and the build plan only
  ever called out Transcript becoming a tab).
- ~~Two-way talk stays a click-toggle, not real push-to-talk.~~ **Resolved in Part 5**: real hold-to-talk,
  `useHoldToTalk`, once the Comms Dock existed to give the mic-routing concept somewhere to live.
- Risk-factor weights (high/medium/low) for the existing six seed alerts are my own read of each
  alert's chips, not sourced from Figma — reasonable, but worth Oleg's eyes if the weighting ever
  matters for something downstream.

**Added beyond the Lane Workspace itself, because `ResponseLadder`'s own spec required it**:
`resumeLadder` (R key) — the mockup/v1 could halt a ladder but never resume it. v2's `onResume` prop
and H/R keyboard pairing made the gap concrete, so it's fixed now rather than carried forward.

**Real bug found and fixed during verification, not a test artifact**: the browser's native trailing
`click` event (which fires after every pointerdown+pointerup on the same element, including a 600ms
hold gesture) was reaching the siren/strobe buttons' "disarm on click" handler and immediately undoing
the arm it had just completed — every successful hold silently self-cancelled. Confirmed live:
`aria-pressed` read `true` at 700ms while still held, then `false` again right after release. Fixed with
a `justArmed()` guard in `useHoldToArm` that the disarm handler checks first. See the hook's doc comment.

Parts 1–2 and 6 carry the two items that didn't get an explicit "yes" (Lane Workspace, wall-stays-open)
— see `DECISIONS.md`'s 5 Oct update. Building them now; flagging anything that reads as a real judgment
call rather than a faithful read of the Figma/STATES.md spec, for Marco to check with Oleg if it comes up.

Each part gets its own commit(s), typecheck + tests, and a live browser verification pass before moving
on — same discipline as phase 1, not a batch rewrite.

## Part 2 notes

**New domain concept, not just new UI**: a lane's unattended *streak* (time since it last had focus,
resets on every visit, drives self-escalation) is distinct from its pre-existing lifetime unattended
*total* (`unattendedSec`, cumulative, feeds shift stats/closeout). Conflating them would have either
kept escalating a lane forever after one early visit, or escalated off a stale lifetime number instead
of the current gap. Added `Incident.unattendedSince` (anchor, cleared on focus) and
`domain/timing.ts#unattendedStreakSec` alongside the existing `unattendedSec`, kept both.

**Judgment calls made, not a direct spec read**:
- `acknowledgeEscalation` (K) silences *that lane's* bar for the rest of the current streak — it does
  not suppress the 60s auto-page, which still fires as its own side effect of the unattended state
  (confirmed against STATES.md §1: ack is `escalated → escalated`, "timer not reset", and the page is
  listed under the `peripheral → escalated` transition itself, not the ack transition). Verified live:
  acknowledging at 45s, then letting the clock run past 60s, still produces the desk page.
- EscalationBar's only primary action on an incident-specific bar is Acknowledge (K). v2's COMPONENTS.md
  doesn't list a "hand to desk 3" alternate action on the bar itself, and full operator-to-operator
  hand-off isn't modeled in the domain yet (no `handoff-requested` state) — out of scope here, not
  forgotten.
- Lane letter/accent coloring on `LaneCard` reuses the existing A=cyan/B=violet/C=neutral convention from
  `LaneWorkspace` and the old peripheral-row stub, rather than introducing new per-priority card coloring
  — priority already has its own P1–P4 badge, stacking a second color system on the same card read as
  more confusing, not less.

**Testing approach**: the 30/45/60s thresholds are exercised with Vitest fake timers
(`vi.useFakeTimers()` + `vi.advanceTimersByTime`) against the mock client's real 1s tick — not mocked
out — so the store tests exercise the same `tick()` → `maybePage()` path production does. Live browser
verification used Playwright's `page.clock` API (installed *before* navigation, so the page's own
intervals are born fake-clock-backed) to fast-forward through all three thresholds without a real
60-second wait; confirmed the card's color/meter and the EscalationBar's text/tier at each one, the
auto-page firing at 60s, acknowledge falling back to the generic desk-page bar, and a re-focused lane's
streak resetting to 0 with its ack cleared. No real bugs found this pass — the state machine behaved
exactly as `STATES.md` specifies at every threshold on the first run.

## Part 3 notes

**A real conflict in the v2 package itself, resolved in Yassine's favor**: the deviations table proposes
replacing the queue's New/Working/Held tabs with a Figma-driven filter; `OPEN-QUESTIONS.md` #4 shows the
Figma and prototype-code disagreeing with each other on what that filter even is (Waiting/Held/Done
today vs. All/P1–P2). Yassine's decision #4 (`DECISIONS.md`) already settled the tabs question directly
— "keep it, add the Hold action," marked **Done** against what phase 1 already built — without
referencing either Figma variant. Read that as closing the tabs question entirely, not as one option
among several still open. So the `All`/`P1–P2` control here is additive: a `SegmentedControl` that
narrows whichever tab is active, sitting below the tabs rather than replacing them. If Oleg's Figma
shows something incompatible with this reading, worth a quick check — but it isn't a re-open of the
Held-tab decision itself.

**Flagged gap, not a judgment call**: v2's `EstateStat` wants four buckets — Live, Motion, Fault,
Offline. `CameraStatus` only has three (`'live' | 'motion' | 'down'`), with nothing distinguishing a
faulted-but-reachable camera from a genuinely offline one. Rather than fabricate a split with no real
backend signal behind it, `EstateStats` renders three tiles (Live/Motion/Fault) and leaves Offline out
entirely. Noted here and worth asking Oleg/backend whether that distinction is meant to come from the
same `down` state with extra metadata, or is a real 4th state — this is a data-model question, not a UI
one, so not mine to invent an answer for.

*Resolved in Part 4*: `STATES.md` §7 turned out to already define both precisely ("fault = degraded
stream, flagged to maintenance; offline = no signal, speaker/deterrents may be unavailable") — missed
when first scanning the docs for Part 3. `CameraStatus` is now a real 4-value type; see Part 4 notes.

**Not dropped, relocated**: the old ribbon's per-camera fault list (which camera, how long down) read as
a second home for information the Estate tree already owns once its pip strip is gone — audit A9's "one
place per job" argument applies here too, even though A9 itself was about the pips specifically. Moved
the down-duration onto each camera's own row in the tree (visible once its site is expanded) rather than
deleting it outright; the ribbon's top-level list would have been the only place `DownDuration` existed,
and dropping it silently would have been a real feature loss the deviations table never asked for.

**Verified live**: EstateStat totals matched the seed data (10 live / 2 motion / 1 fault) and the shape
convention (circle/diamond/square, audit B10) carried over from the old pips. The down camera's row
showed a running duration. The old `.pip`/`.faults` markup is gone from the DOM. The priority filter
correctly narrowed New-tab rows to P1/P2 only and restored on switching back to All. Wall toggle still
present and functional (Part 4's job to replace). No real bugs found.

## Part 4 notes

**Shipping a Figma-pending item**: the wall staying open while incidents are open is one of the two
items Yassine wanted to see on Figma before deciding (`DECISIONS.md`, 5 Oct). That call isn't happening
in a structured way, and the 5 Oct note already says to build ahead of it — this is where that risk
actually lands. `toggleWall()` no longer refuses while lanes are open; the overlay only ever covered the
centre column (audit A11), so lane cards, the EscalationBar and their timers are untouched underneath
it. Worth a confirmation from Marco before this reaches real use, per the standing note on both
Figma-pending items.

**`CameraStatus` grew a real 4th value**: `CameraWall`'s own filter tabs (`'all'|'live'|'motion'|'fault'
|'offline'`, v2 COMPONENTS.md) can't be built faithfully on 3 states — "Order: motion, fault, offline,
then live" only makes sense if those are 4 distinct, mutually exclusive buckets. `STATES.md` §7 (missed
during Part 3's scan, worth noting for next time) defines both precisely, so this isn't invented: fault =
degraded stream, still live, flagged to maintenance; offline = no signal, speaker/deterrents may be
unavailable. `types.ts#CameraStatus` is now `'live' | 'motion' | 'fault' | 'offline'`; seed data split
the one existing down camera into one of each so both paths are actually exercised, not just typed.

**Byproduct: `cameraSummary` became an honest exclusive partition.** It used to return `live: total -
down`, which *included* motion cameras (carried over from the phase-1 ribbon's summary line). The Wall's
tab counts need a strict partition — a camera can't be in two tabs — so `live` now means exactly
`status === 'live'`, matching `motion`/`fault`/`offline`. This changes what the EstateStat row and
TopBar's health pill show (e.g. "7 Live" where it used to overlap into "10 Live"); TopBar's own `cams.live
+ cams.motion` reasoning wasn't affected since it already computed "working" as open-incidents-plus-
motion separately, and its health pill now does `total - fault - offline` inline rather than reading a
pre-blended `live` field. The old "N camera fault" pill is now "N camera issue(s)" since it covers two
real failure modes, not one.

**Camera view without an incident is deliberately not built**: v2 deviations#13 says a wall tile for a
camera with no owning lane should open "a camera view" — that screen is Part 7 (new-in-v2, purely
additive), not built yet. Building a one-off partial version of it here to serve just this click would be
scope creep beyond what Part 4 replaces. `CameraTile` says so via a toast instead of a dead click; a
tile for a camera an open lane *does* own focuses that lane and closes the wall (the one interaction this
part can actually complete end to end).

**Real bug found and fixed during verification, not a test artifact**: the Camera Wall overlay rendered
as a squashed strip at the bottom of the screen instead of covering the centre column — `.wall-overlay`'s
`position: absolute; inset: 0` was resolving against `.cams-region` (also `position: relative`, a
leftover from the old pip-tooltip system removed in Part 3), not `.center`, because `.wall-overlay` is a
DOM child of `.cams-region`, which sits nearer in the ancestor chain. Fixed by dropping the now-vestigial
`position: relative` off `.cams-region`. Caught via a screenshot during live verification — the "Camera
wall" header and tabs rendered, but no grid, and a scripted tile click failed because the tile was being
occluded by footer/centre elements outside the (mis-sized) overlay. Re-verified after the fix: full-size
grid, correct tile order, filter tabs, lane-focus click, unowned-camera toast, and the wall staying open
with an incident active, all confirmed with a clean screenshot.

## Part 5 notes

**Resolves two Part 1 deferrals, not just builds something new**: Timeline/Transcript tabs and real
hold-to-talk were both explicitly left for "once the Comms Dock exists" — see the struck-through items
above. Worth noting for future parts: deferrals like this are easy to lose track of once the part that
was blocking them ships; grepping the build plan for the blocking part's name before starting it is
cheap insurance.

**Hold-to-talk's start/stop had to be designed, not just read off STATES.md**: the spec says "hold Space
/ hold button, release" with no arming delay (unlike siren/strobe's 600ms — confirmed by its *absence*
from Talk-down's row in the Deterrents table, Section 4). But the existing `toggleMic` command is a
genuine toggle (bind if free, release if owned-by-me), which doesn't map cleanly onto "press always
means talk, never means hang up" — a real radio's PTT release doesn't drop the channel. Resolution,
with zero backend changes: the Talk button's press handler calls `toggleMic` only when this lane doesn't
already own the mic (claims it, same as before); release is purely local UI state, never touches the
server. The M key and CommsDock's "Move mic here" button still call `toggleMic` unconditionally, so M
keeps its existing, already-documented toggle behavior (open/close) as the one remaining explicit-release
affordance. `useHoldToTalk` (new hook) has no arm delay or progress fill, unlike `useHoldToArm` — a
genuinely different gesture, not a renamed copy.

**StatusBar wasn't in the one-line Part 5 description, but is still this part's job**: the deviations
table's full text for this row says the old voice strip splits into *two* replacements — Comms Dock
(per-lane, rich) and "Status bar shows mic and running sirens" (global, minimal). Built both; leaving
the global one out would mean a siren running on a lane you've stepped away from becomes invisible the
moment you're not looking at that specific lane, which the audit's whole throughline (EscalationBar,
LaneCard meters) argues against. No other build-plan part owns "Status bar."

**Judgment call — Notes is not a third tab**: v2 COMPONENTS.md's generic Tabs example says "Timeline ·
Transcript · Notes," but that phrase turns out to describe `RecordModal`'s tabs (a Part 7 sealed-record
view), not necessarily this lane's live tabs — confirmed by `UI-SPEC.md`'s `N` shortcut ("Jump to note
field"), which only makes sense if the note field stays a persistent, always-reachable input rather than
hidden behind a tab click. Kept the note field exactly where it was.

**Real bug found and fixed, not a test artifact**: `LaneWorkspace` was rendered with no `key` prop in
`Lanes.tsx`, so React never remounted it on a lane switch — local state (note draft, and now also which
watch-tab is open) silently carried over to whatever lane you switched to next. Existed since Part 1;
only became obvious now that there's a second piece of local state (`watchTab`) to leak alongside the
note draft. Fixed with `key={focused.id}`. Verified live: typed a note into Lane A, switched to Lane B
cold (no mic bound, so no confirm dialog in the way) — note field and watch-tab both reset correctly:
empty field, Timeline selected. A first verification attempt looked like the fix had failed, since the
note text was still showing after pressing `B` — turned out the mic *was* bound to Lane A at that point,
so `requestFocus` correctly opened the mic-confirm dialog instead of switching focus at all (existing,
correct, unrelated behavior); re-tested without binding the mic first and the fix held.

**Verified live**: old `.voice-strip`/`.vs-*` DOM confirmed gone; `StatusBar` renders "Mic: Unbound ·
Sirens: None running" with no incident open; pressing Talk shows the `.talking` pulse immediately,
`aria-pressed` flips true, CommsDock updates to "Mic open to this lane" with the live transcript line,
StatusBar's Mic field updates to the lane letter; releasing clears the pulse but keeps the binding
(`aria-pressed` stays true); re-pressing while already bound adds no duplicate transcript line; the
MicConfirmDialog flow (pre-existing, untouched) still correctly gates a focus switch while the mic is
bound elsewhere.

## Part 6 notes

**Not just a rename — the ladder's own meaning changed**: v1/phase 1's 4 stages were all spoken AI
announcements, escalating in tone, ending in an automatic siren. v2's STATES.md §3 replaces this with 1
spoken stage (Talk-down) followed by 3 escalating *actions* (Siren auto-arms, Keyholder call queues,
Dispatch waits for the operator) — a different shape, not new labels on the old one. `buildCallout`
(dynamic, built from the alert's own descriptors) is now Talk-down's sole content; the old static
intro/final-warning/closing lines are retired, not ported forward.

**Timings changed too, deliberately**: STATES.md's 30s/45s/60s for Talk-down/Siren/Keyholder are
identical to `UNATTENDED_NOTICE/WARNING/ALARM_SEC` — confirmed this isn't a coincidence (both model the
same "how long has this lane gone unaddressed" question) and wired `LADDER_STAGES` to reference those
constants directly rather than duplicating the numbers. Stage 1 no longer fires at t=0 the way v1's did;
the ladder now starts in a new `'armed'` status (counting toward Talk-down, not yet speaking) — this
status already existed in `types.ts` with a comment ("waiting for stage 0") but was never actually set
anywhere, so this wires up dead-but-anticipated code rather than inventing new state.

**Dispatch has no `atSec` — designed, not a bug**: STATES.md's duration column is literally "—" for
Dispatch, distinct from Keyholder's "60s". Read as: Dispatch isn't a 4th timed rung on the automatic
ladder at all, it's a standalone operator-confirmed action, available any time (not gated on Keyholder
having fired — a P1 might warrant jumping straight to it) and *including when the ladder is suppressed*
(a judgment call I got wrong on the first pass — see the real-bug note below). `LadderStageDef.atSec`
is now optional; `tick()`'s firing loop and `secondsToNextStage` both skip stages without one.

**Judgment call — dimmed means dimmed, not disabled**: "Shown dimmed for P3/P4" reads as a visual
treatment (muted styling, same `.dim`/opacity convention as the P4 queue rows), not a hard block —
consistent with the project's standing pattern of operator judgment over automated gates for the most
severe actions. The button stays clickable for P3/P4, just visually de-emphasized.

**Judgment call — no confirm-dispatch hotkey**: unlike H/R, STATES.md's Deterrents table lists no key
for Dispatch, and it's the one truly irreversible action in the whole app (can't un-call the police) —
click-through with an in-app confirm dialog only (matching the project's no-`window.confirm()` discipline,
audit C7), consistent with how "Close incident" also has no forced global hotkey.

**Closeout "adapted to the new layout" scoped narrowly, not as a 3-step rebuild**: v2's CloseoutModal
spec lists `step: 'memo' | 'next-steps' | 'done'`, but a full 3-step rebuild would entangle with the
still-**Blocked** Report/Record merge (`DECISIONS.md` #5 — needs the History feature, which doesn't
exist). Scoped this part to what's actually unblocked: the recap's "Voice stages played: N of 4" line
(meaningless once stages have real names and Dispatch has no fixed total) became "Ladder reached:
{stage name}".

**Real bug found and fixed, not a test artifact — this time caught before shipping, not after**: my
first pass gated `confirmDispatch` behind `status !== 'suppressed'`, reasoning that a suppressed ladder
(allow-listed plate, camera fault) shouldn't escalate to Dispatch. Live-testing against a suppressed
seed alert (`a3`, "camera fault, not a presence event") showed the Confirm Dispatch button never
rendering — correct per my own logic, but wrong: `setSiren`/`setStrobe` have no ladder-status guard at
all, so an operator can already override suppression manually for those; Dispatch should follow the
same discipline, not invent a stricter rule STATES.md never stated. Fixed by dropping the suppressed
check everywhere (component, client, and a new store test exercising it against `a3` directly) — only
`'complete'` blocks it now.

**Verified live**: full ladder progression at t=0/30/45/60s (Armed → Talk-down → Siren auto-arms,
without halting the ladder → Keyholder, no further countdown since Dispatch has no atSec); Confirm
Dispatch's in-app dialog, Cancel leaving the ladder untouched, Confirm producing "Stage 4 confirmed ·
Dispatch" and flipping to Complete; the dispatch button dimmed for a P3/P4 lane and available (not
hidden) for a suppressed one; a peripheral lane reaching Keyholder producing a toast naming the lane;
the closeout recap showing the real stage name reached. StatusBar's Sirens field picked up the
ladder-armed siren automatically, confirming it isn't wired only to the manual setSiren path.

## Part 7 notes (camera view without an incident)

**Part 7 is too big for one pass — split into sub-parts rather than attempted whole.** The build plan's
one-liner bundles seven genuinely different screens. Two are explicitly blocked already (History needs
the still-open Report/Record merge; sign-in/lock needs the Lionston OTP flow, neither of which changed
since `DECISIONS.md`). Of what's left, Camera View closes a loose end I left myself in Part 4 (the
"camera view isn't built yet" toast on an unowned wall tile) and is the most self-contained, so it went
first. Shift report, Settings and Command palette are reasonable next picks, in roughly that order of
value; Help is lower priority since it's mostly content authoring, not logic.

**Scoped narrower than the full CameraWorkspace spec, flagged not dropped**: v2's spec has speech,
deterrents and notes write to a "site log" while viewing a camera, then migrate into the new lane on
Raise. Phase 1 has no pre-incident logging surface at all — `CommsDock`, `useHoldToTalk` and
`setSiren`/`setStrobe` all take an `incidentId` throughout the codebase — building a parallel no-incident
path for them would be a real architectural fork, not a small addition, for a flow the real UX probably
doesn't need anyway: an operator who sees something worth talking to on an idle camera raises the
incident first, then has full deterrent/talk capability from inside the new lane immediately, which
already works end to end. This version of `CameraWorkspace` is: view the camera, browse other cameras at
the same site, raise an incident at a chosen priority. Documented here as the explicit scope cut it is,
not discovered as a gap later.

**Raising without an AI alert needed a real design decision, not a shortcut**: every other alert in the
system has `derivePriority`-computed priority (Yassine, 1 Oct: "never set by hand"). An operator raising
straight from a camera has no AI severity to compute from — there's no alert yet, hence no computed
value to defer to. Rather than add a second priority representation (a hand-set field some code paths
read and others don't), the new alert's `severity`/`insidePropertyLine` are chosen so `derivePriority`
lands on exactly the tier the operator picked — P4 needs severity 3 + outside-the-line specifically,
since severity itself tops out at 3. Every other component (Queue, LaneWorkspace, the closeout recap)
keeps working completely unchanged; they have no idea this alert didn't come from the AI.

**Breaking attention reused `setFocus(null)` wholesale, not a new mechanism**: STATES.md §2 says camera
view "breaks attention for all lanes." The attention model (Part 2) already keys entirely off
`focusIncidentId` — a lane only reads as attended when it IS the focus. Opening camera view therefore
just calls the existing `setFocus(null)`, the same call a focus switch already makes; every lane
(including the one that was focused) starts counting its unattended streak immediately, no new state or
special-casing needed in the escalation selectors at all.

**Verified live**: opening a wall tile for an unowned camera correctly opens CameraWorkspace and closes
the wall; the site-camera strip switches which camera is shown without touching focus a second time;
raising at each of the four priorities produced an alert whose `derivePriority` matched exactly; the new
lane integrated cleanly with every earlier part (ladder started Armed with the usual 30/45/60s timing,
Confirm Dispatch available and undimmed at P1, CommsDock and StatusBar both correct) with no adjustments
needed anywhere; Esc correctly restored the lane that was focused before camera view opened; the Raise
button correctly disabled with a hint once three lanes were already open. No real bugs found.

## Part 7 notes (Shift report)

**Needed one genuinely new piece of server state, not just a derived view**: `ShiftStats` already tracked
running totals (closedAttendedSec, visits, etc.), but `closeIncident` discarded the incident entirely
after producing its one-off `IncidentReport` — there was no list of what actually got closed this shift
to build a table or an hour histogram from. Added `Snapshot.closedThisShift: ClosedIncidentSummary[]`,
appended to on every close, carried in `incident.closed`'s own event payload so the client-side reducer
(which has no access to the server's internals, only what's on the event) can replay it correctly from a
buffered-event catch-up the same way every other piece of state already does.

**`ClosedIncidentSummary` stores `severity`/`insidePropertyLine`, not a precomputed priority** — same
discipline as everywhere else in the app: `derivePriority` is the one place priority gets computed, so
the summary row keeps its inputs, not an output that could drift out of sync with the formula.

**Real bug caught by my own component, not live testing**: wrote the table's "Closed" column using
`c.closedAt.slice(11, 16)` (matches every other timestamp display in the app — UTC digits read straight
off the ISO string) but wrote `closedByHour`'s bucketing with `Date#getHours()`, which reads the
machine's *local* timezone. The two would have silently disagreed by however many hours off UTC the
deployment machine sits at — caught by re-reading my own code before running it live, not by a failing
test (the first test draft used `Date` objects too, so it wouldn't have caught this either). Fixed by
bucketing off the same string slice the table uses.

**Verified live**: KPIs and the empty-state message correct with nothing closed yet; closing one incident
updates the KPI row, adds the correct table row, and lights up the matching hour on the histogram; Copy
summary writes to the clipboard and confirms with a toast; Esc closes the modal. No real bugs found in
the live pass (the timezone bug above was caught beforehand, while writing the code).

## Part 7 notes (Settings — theme + typeface)

**Light theme isn't invented — it's Oleg's own, read through this project's existing token names.**
`docs-v2/tokens/cortai-noc-v2-tokens.css` turned out to contain his real, complete design system,
including a full light theme built on its own numbered primitive scale (428 contrast pairs, his own
`check_contrast.py`) — not something I expected to find sitting in the reference package. That file's
architecture (semantic tokens like `--color-status-critical-fg` built from primitives like `--red-700`)
is more granular than this project's flat token set (`--red`, `--red-bg`, etc.), and adopting it wholesale
would be a separate, much bigger migration than "add a Settings modal." Instead, each of this project's
existing ~20 color tokens maps onto its nearest equivalent in his file for the light variant — documented
inline in `tokens.css` so the correspondence is traceable, not a reinterpretation. Three typefaces (IBM
Plex default, Inter + JetBrains Mono, Atkinson Hyperlegible) switch via `[data-typeface]`, matching
`UI-SPEC.md` §7 exactly, including the two `localStorage` key names (`sentry.theme.v2`, `sentry.face`) —
kept as-is rather than renamed, so a workstation that ever runs the real prototype alongside this build
shares one stored preference instead of each silently ignoring the other's key.

**Real bug, caught by the test suite before it ever reached a browser**: `store.ts`'s `initialUi` reads
`appearance.getStoredTheme()`/`getStoredTypeface()` at module-eval time to seed the UI state — and
`appearance.ts` called `localStorage`/`document` directly, unguarded. The whole domain/store layer runs
its unit tests in a plain Node environment on purpose (`vite.config.ts`: fast, no jsdom overhead), so
just *importing* `store.ts` under Node started throwing — breaking every single test in `store.test.ts`,
not just new ones. Fixed by feature-detecting `localStorage`/`document` in `appearance.ts` and falling
back to sensible Node-safe defaults (dark/plex, no-op DOM writes); added `appearance.test.ts` as
regression coverage for exactly this. A reminder that adding a browser-coupled module anywhere the
store layer touches at module scope needs the same DOM-optional discipline the rest of that layer
already has — not obvious until the test suite actually caught it.

**Judgment call — only Settings' own two radiogroups got real roving-focus arrow-key support.**
`UI-SPEC.md` §6 says "Theme and typeface are radiogroups with arrow keys," and three *other* existing
radiogroups in the app (Queue's P1–P2 filter, CameraWall's status filter, CameraWorkspace's raise-
priority selector) are click-only today, pre-dating this part. Built a small reusable
`useRovingRadiogroup` hook and used it for Settings specifically, since that's what this part asked for;
retrofitting the other three is a real, worthwhile, but separate accessibility cleanup, not something to
fold into "add Settings" unannounced.

**Verified live**: default theme has no `data-theme` attribute (dark, matching the CSS default); clicking
Light sets the attribute and repaints the whole app correctly (confirmed `body` background/text color
match the new tokens exactly); arrow-key roving focus moves both the selection and real DOM focus
together across the typeface group; the computed `font-family` reflects each selection's full fallback
chain; both settings persist under their exact spec'd `localStorage` keys and are restored correctly
before first paint on reload (no flash observed). Screenshot-checked the light theme across every region
of the app (estate tree, queue, watch list, status bar) — legible throughout, no washed-out elements.

## Part 7 notes (Command palette)

**Judgment call — no `scope: LaneId | 'all'` tab.** The spec's prop table lists one, but with a 3-lane
cap, the "Lanes" group already lets you jump to any lane directly from the full list, and "Focused lane"
actions are already inherently scoped to the one lane that's focused — there's only ever one. A dedicated
scope tab felt like Figma affordance carried over from a design meant to scale further than this app's
own 3-lane ceiling ever will; added complexity without matching value here. Flagged as a deliberate
simplification, not a missed requirement, in case it matters once the real interaction model lands.

**"Destructive commands require Enter twice" needed a real decision about where authority lives.**
Confirm Dispatch already has its own on-screen confirm dialog (Part 6), reachable by clicking the lane's
own button. The palette is a *second*, independent entry point that can't reach into that dialog's local
component state — so it needed its own safety gate, which is exactly what the spec's double-Enter
instruction is for. Implemented as: first Enter arms the command (shows "Press Enter again to confirm",
the ladder stays untouched), second Enter actually calls `confirmDispatch` directly, bypassing
LaneWorkspace's dialog entirely rather than trying to trigger it remotely. Every other command in the set
either reversible or itself just opens an existing confirm surface (Close incident opens the closeout
flow, it doesn't close anything by itself) — Confirm Dispatch is genuinely the only one that fires a
real, irreversible effect straight from a single keystroke, which is why it's the only one marked
`destructive` in `buildCommands`.

**Ctrl/⌘+K intentionally works from inside a text field** (the note field, closeout memo, anywhere) —
every other global hotkey in the app is deliberately suppressed while typing (audit C1), but real
command palettes (Slack, Linear, GitHub) conventionally work everywhere, and that's the expectation this
follows. It still won't open on top of a genuinely blocking flow (closeout, report, mic confirm) — the
browser's own Ctrl/⌘+K (address-bar search) is suppressed either way so the keystroke never leaks out to
the OS/browser even when the palette itself doesn't open.

**No dedicated toolbar button.** Shift report/Settings/Keyboard shortcuts all got a TopBar button; the
palette didn't, on purpose — it's meant to be keyboard-first by design, and `ShortcutsLegend` already
documents the key. Adding a button mostly for pointer-discoverability would cut against what makes a
command palette fast in the first place; flagged as the deliberate choice it is, not an oversight.

**Verified live**: Ctrl+K opens the palette with focus landing in its input; groups are conditional and
correct (no Lanes/Focused-lane group with nothing open; both appear once a lane exists); typing filters
correctly; Enter runs a non-destructive command (Shift report) and closes the palette; Confirm Dispatch's
double-Enter gate holds the ladder untouched after the first Enter and only fires on the second; Ctrl+K
opens correctly from inside a focused text input without losing its draft text; the underlying lane's
state (note draft, ladder) was unaffected by opening/closing the palette around it. No real bugs found.

## Part 7 notes (Help)

**A real content deliverable was sitting in the reference package, not just a spec.** `docs-v2/prototype/
help/help.js` turned out to be Oleg's actual, complete Help content — 41 articles across 7 sections, 27
real screenshots (`.webp`, his own dark-theme captures), 4 inline-SVG diagrams, a documented Markdown
subset, and a "loading contract" section in `docs-v2/docs/HELP.md` addressed explicitly to the React
build. This changed the shape of the work: not "write 41 articles," but "build the renderer and
navigation for content that already exists." Converted `help.js` → `public/help/help.json` (plain data,
no transform of the words themselves) and copied the 27 screenshots into `public/help/img/` — both
shipped as real static assets, loaded lazily on first open per the loading contract, not bundled.

**Content fidelity: shipped verbatim, not edited to match this build's exact state — flagged instead.**
Auditing and rewriting 41 real articles to match every judgment call this build has made along the way
would be a large, error-prone content-authoring task of its own, and not mine to do unilaterally — these
are Oleg's words. Six articles describe screens that don't exist in this build yet: `sign-in`,
`lock-screen`, `connection-lost`, `sign-in-problems` (all blocked on the Lionston OTP flow) and
`incident-records` (blocked on the Report/Record merge, `DECISIONS.md` #5) — `helpContext()` simply never
routes to them, but they're still reachable by search or by clicking through the tree. Eight articles
reference a **T** "Take next" key/button (`take-alarm`, `first-alarm`, `close-incident`, `lane-lifecycle`,
`queue-priority`, `keyboard-shortcuts`, `lane-limit`, `sign-in`) that this build never bound — the actual
interaction here is clicking a specific queue row directly, which `take-alarm`'s own second half
("Take a specific alarm") already describes correctly. Worth a quick confirmation with Oleg on whether T
is still intended, same standing note as the rest of this project's Figma-pending items.

**A second, different CSS-variable naming convention showed up, not just the two from Part 6's tokens
work.** The 4 diagrams' inline SVGs reference `var(--c-text-primary)`, `var(--c-status-ok-solid)`, etc. —
a *third* naming scheme, distinct from both this project's own flat tokens and Oleg's semantic
`--color-*` tokens from Settings. Rather than rewrite 4 real SVGs (the same "not mine to edit" reasoning
as the article text), added a scoped `--c-*` alias block on `.help-diagram` mapping each of the 18 names
actually used to this project's existing tokens — the SVGs render in this app's theme unmodified.
Verified live: a diagram's text computed to this project's actual `--text-2` color, not a missing-variable
fallback.

**The Markdown-subset renderer is hand-rolled, not a library** — the full grammar (headings, lists,
numbered steps, tables, 5 callout types, figures, diagrams, key combos, internal/external links, and 5
inline UI tokens) is documented in `help.js`'s own header comment and is small and fixed enough that a
~250-line parser (block splitter + one combined inline regex) covers it completely, with React elements
built directly rather than `dangerouslySetInnerHTML` over trusted-but-still-rendered article text (the
one exception is the 4 diagrams' own inline SVG, which really is `dangerouslySetInnerHTML` — justified in
the code because that markup is static, developer-authored content copied verbatim, not live user input).

**Judgment calls, scoped down from the full tree/search spec:**
- Tree keyboard nav supports Up/Down (flat roving focus across visible rows) and Right/Left
  (expand/collapse a section) but not Home/End — a full WAI-ARIA tree widget's remaining interactions,
  lower value than getting the primary navigation path solid. Click always works regardless.
- One "Help" command in the palette's Navigation group, not all 41 articles as individual commands (the
  real spec's "every article is a command") — 41 more entries would have swamped the palette's existing,
  already-small Navigation group for a convenience search already covers once Help itself is open.
- `helpContext()` only implements the rows STATES.md §10 lists for screens this build actually has; the
  "sites sheet" row (a mobile-only drawer state) isn't tracked in global `UiState` and was left out rather
  than approximated.

**Verified live**: F1 with no lanes open opened `console-overview`; with a lane open, `lane-workspace`;
with a lane escalated (≥45s), `escalation` — confirming STATES.md §10's priority order held in practice,
not just in the one new test file covering `helpContext()` in isolation. Tree click-navigation, search
("/"-to-focus, all-terms-must-match, Enter opens the top hit), a diagram rendering in-theme, a table and
a numbered-steps list, Related links, Previous/Next in tree order, and the meta line all confirmed with
real content. The figure lightbox's hotspot markers matched its legend 1:1 (12 and 12 on the article
checked); Esc closed the lightbox first and the whole modal second, exactly as specified. No real bugs
found in the live pass.

## Bug fix, 21 Oct: S/L never actually worked

**Found by Marco while scripting a demo for Yassine, not by live verification here.** The Siren and
Strobe buttons have shown `<kbd>S</kbd>`/`<kbd>L</kbd>` hints since Part 1, but the literal keys were
never wired anywhere — `useHoldToArm`'s keyboard handling only ever listened for Enter/Space while the
button itself had DOM focus (reachable only by Tab-ing to it, which nobody would discover), and neither
key was in `useHotkeys.ts`'s global listener or `ShortcutsLegend`. Pressing **S** from anywhere else in
the console, which is what the button's own hint promises, silently did nothing. Missed in every prior
live-verification pass because testing used pointer-hold on the button directly, never the literal key.

Fixed by making S/L real global hotkeys on the focused lane (`useHotkeys.ts`, matching H/R/M/W/K), hold
600ms to arm, single press to disarm (STATES.md §4's actual stop column — not a hold to turn off, which
the Enter/Space-on-button path already got right but the new global path needed to match). Rather than a
second, disconnected timer with no visual feedback, `useHoldToArm` grew a small two-slot registry (siren/
strobe — at most one `LaneWorkspace` is mounted at a time, so no need to key it by incident) that a
global keydown/keyup can drive directly, so the button's own hold-fill animation plays correctly
regardless of which input method triggered it. Both now documented in `ShortcutsLegend`, where they were
never listed before either.

Verified live: a tap released before 600ms doesn't arm; the `--hold` CSS variable reads mid-progress
during an active global-key hold (confirming the same hook instance drives both paths, not a disconnected
timer); a full hold arms and updates `StatusBar`'s Sirens field; a single press while armed disarms
correctly for both Siren and Strobe; typing a literal "s" inside the note field does nothing to the siren
and the typed text is unaffected (the existing `isTypingTarget` guard already covered this correctly once
S/L were added through the same dispatch path as H/R/M).

## Bug fix, 21 Oct: clicking a Working-tab queue row did nothing

**Found by Marco testing the live app ahead of the demo recording** — clicking a row in the Working or
Held tab appeared to do nothing at all, with no error and no visible change. Traced to
`MockNocClient.openIncident`: when an incident already exists for the clicked alert (true for every
Working-tab row, since that's what "Working" means), it returns the existing incident as-is and never
calls `setFocus`. The row still renders a `Lane X` tag and the same `role="button"`/hover styling as a
real "take" action, so there was nothing distinguishing "this will open a lane" from "this just tells you
which lane it's already in" — the row looked equally clickable either way, but only one case did anything.

Fixed in `store.ts`'s `openIncident` command, not the client: if an incident already exists for the
clicked alert, the command now calls `requestFocus` on it instead of re-running `openIncident` — the same
safe, mic-confirm-aware path `LaneCard`, `EscalationBar` and the command palette already use to jump to
an open lane. An alert with no incident yet (New/Held, lane permitting) is untouched and still only
steals focus if nothing else currently has it, so "take" still can't interrupt whatever you're already
working.

Verified live: with two lanes open (A focused, B peripheral), clicking the Working-tab row tagged
`Lane B` moved focus there (confirmed via the Other Lanes card list: B dropped out of it, A took its
place) — the exact scenario reported. Clicking an already-focused lane's own row is a no-op, same as
clicking its own lane card. Opening a second New-tab alert while one is already focused still leaves
focus where it was, unchanged from before. No console errors. All 58 existing unit tests still pass.

## Bug fix, 26 Oct: unit tests crashed on Node 24/25 (Yassine's review)

**Reported by Yassine during v2 sign-off review**, which also carried the approval for this build overall
and for the single-Lane-Workspace / wall-stays-open-during-incidents decisions specifically (both
confirmed live on his machine, no changes needed there). The test bug: `appearance.test.ts` and
`store.test.ts` crashed on his Node (24/25) — 2 files, matching what he reported. Root cause: newer Node
ships a global `localStorage` as a getter, not a plain value, and that getter itself throws
(`ERR_INVALID_ARG_VALUE: --localstorage-file ...`) unless the process is launched with
`--localstorage-file`. `appearance.ts`'s `hasStorage = typeof localStorage !== 'undefined'` looks like a
safe existence check, but `typeof` on a declared getter still *invokes* it — so the guard itself was the
thing crashing, not `getItem`/`setItem` as such (Yassine's diagnosis was slightly off on the exact call
site, but the fix he suggested — don't trust a bare `typeof` check — was exactly right).

Reproduced locally with `NODE_OPTIONS="--experimental-webstorage" npx vitest run`: identical 2-file crash,
both erroring at `appearance.ts`'s `hasStorage` line. Fixed by wrapping the whole probe (`typeof` check
and a real `getItem` call) in try/catch (`detectStorage()` in `appearance.ts`), so any environment where
`localStorage` exists but is unusable is treated the same as one where it's simply absent — both already
meant "fall back to defaults, skip persistence" before this fix, only the detection step was unsound.

Verified: plain `npx vitest run` still passes (58/58), `NODE_OPTIONS="--experimental-webstorage" npx
vitest run` now also passes (58/58, no crash), typecheck clean.

## Part 8 notes (sign-in, lock, connection-lost — auth domain/mock layer)

**First commit of Part 8, scoped deliberately small**: the auth domain types, constants and
`MockNocClient` implementation, with no UI yet — matching Yassine's "small commits... one PR per point"
rather than landing the whole point at once. Screens (sign-in form, desk picker, lock screen,
connection-lost banner) and gating `App.tsx` behind a session are the next commit(s).

What's here: `AuthOperator`/`SessionStatus`/`AuthSession` in `types.ts`; `ErrorCode` gained
`INVALID_CODE`/`CODE_EXPIRED`/`EMAIL_LOCKED`/`RATE_LIMITED`/`RESEND_TOO_SOON`, `ApiError` gained
`attemptsLeft`/`retryAfterSec`, reusing the existing `Result<T>` pattern rather than a parallel auth-error
type; `OTP_*`/`EMAIL_LOCK_MIN`/`SESSION_MAX_HOURS`/`IDLE_LOCK_MIN` in `domain/constants.ts`;
`requestCode`/`verifyCode`/`selectDesk`/`lock`/`signOut` added to `NocClient` and implemented in
`MockNocClient` per Yassine's exact mock rules (any email, `123456` valid, `000000` expired, 3 wrong
locks for 15 min, resend cooldown 30s, 5 codes/email/hour) — per-email state in a `Map`, independent
per address. No separate unlock endpoint: the lock screen's "fresh email code" reuses `requestCode`/
`verifyCode`, per `DECISIONS.md`.

Verified: `src/api/mock/auth.test.ts`, 9 tests — valid/expired/wrong codes, the 3-strike lock and its
15-minute expiry (via `vi.advanceTimersByTime`), resend cooldown, the hourly rate cap, desk-selection
guards (no session yet / desk not offered to this operator), the full request→verify→pick-desk→lock→
sign-out sequence, and that two different emails never share lockout state. Typecheck clean, full suite
67/67 (58 existing + 9 new).

**Second commit: the sign-in screen itself, and the `App.tsx` session gate.**

`AppState` gained `auth: AuthSession`, alongside `server`/`ui` — deliberately a sibling of `server`, not
inside it: the mock "server" connects and starts ticking regardless of session (STATES.md: lane timers/
ladder/paging run whether or not anyone is signed in), so gating the console has to be independent of
whether a snapshot exists. `NocStore` gained thin passthroughs for `requestCode`/`verifyCode` (returning
the raw `Result` — the screen needs the specific error code and `attemptsLeft`/`retryAfterSec` to show
the right copy, unlike most commands which collapse failures into a toast) plus `selectDesk`/`lock`/
`unlock`/`signOut`, which do update `auth`. `useAuth()` added to `store/context.tsx` alongside the
existing `useServer`/`useUi`.

`SignInScreen.tsx`: three local steps (email → code → desk), matching the sign-in help article's own
flow and the error-state table from sign-in-problems (adapted from password wording to code wording).
Resend countdown and the locked-email message both read off `useNow()` against an absolute timestamp,
the same pattern the ladder/unattended timers already use. `App.tsx` renders it whenever
`auth.status === 'signed-out'`, before the existing viewport gate and console shell.

**Not yet handled by this commit**: `auth.status === 'locked'` currently falls through to the normal
console (lock screen is the next commit, not this one — nothing reads `'locked'` yet except the type
itself). Help content for the 4 affected articles still has the old password wording (tracked in
`DECISIONS.md`).

Verified live via Playwright: lands on sign-in, not the console, on load; empty-email and malformed-code
client-side validation; wrong code shows "N attempts left" and decrements correctly; `000000` shows
"expired" and — confirmed by then still succeeding on the real code — does **not** burn an attempt;
resend button is disabled with a live countdown right after the first send; correct code reaches the
desk step with all 4 desks offered; picking one loads the actual console (`.topbar` present); a fresh
email hit 3 real-wrong-codes in a row and got the lockout message. No console errors beyond an unrelated
favicon 404. Typecheck clean, full suite still 67/67 (this commit added no new unit tests of its own —
the screen is a thin, already-tested-at-the-client-layer wrapper; its own correctness was verified live).

**Third commit: the lock screen, manual + idle.**

`AuthSession` gained `email` (set at `selectDesk` time) so the lock screen can re-request a code without
asking the operator to retype it — `LockScreen.tsx` auto-calls `requestCode` on mount and skips straight
to the code step, otherwise reusing `SignInScreen`'s error-copy and resend-countdown pattern almost
verbatim. Unlock is `verifyCode` + `store.unlock()` (a local status flip — no server-side meaning to
"locked" at all, per the lock-screen article: lanes/timers/paging keep running regardless, confirmed by
`useIdleLock`/`MockNocClient` never checking it).

`useIdleLock.ts` (new hook): tracks `mousemove`/`mousedown`/`keydown`/`wheel`/`touchstart` against a ref,
auto-locks after `IDLE_LOCK_MIN` (15) idle minutes, but — matching the article's one still-accurate rule —
**only when no lane is open**, so a lane you're quietly watching can never lock itself out from under
you. Resets its baseline the instant it goes active again (unlock or fresh sign-in), otherwise time
spent locked/signed-out would count against the clock and re-lock on the very next tick. `App.tsx` wires
it with `auth.status === 'active'` and `server.incidents.length > 0` as the two inputs, and now also
renders `LockScreen` whenever `auth.status === 'locked'`. `CommandPalette` gained "Lock screen" (always)
and "Sign out" (only listed when no incidents are open — left out entirely rather than offered and
refused, matching how `focusedCommands` already conditions on `focused`).

The "While you're away" panel (open lanes + unattended minutes + alarms-waiting count) and the disabled
"Sign in as another operator" button only appear/engage when a lane is actually open, per the article.

Verified live via Playwright: manual lock from the palette shows the lock screen; wrong-code/correct-code
both behave exactly as the sign-in screen's own error states; unlocking restores the console; with no
lane open the away-panel is absent and "sign in as another operator" is enabled; with one open, the
panel lists it (`Lane A`, `Unattended 0m`, `Alarms waiting 4`) and that button disables. Idle lock
verified with Playwright's `page.clock` (fast-forwarded 16 simulated minutes, no real waiting): locks
with no lane open, stays unlocked the same 16 minutes with one open. No console errors beyond the same
unrelated favicon 404. Typecheck clean, full suite still 67/67.

**Fourth commit: the connection-lost banner.**

No real transport to actually lose — this is the client-UI-only `ConnectionState` the connection-lost
help article's own prototype note asks for ("run Simulate: connection lost from the command palette...
8 seconds"), not a thing `MockNocClient` knows about at all. `store.simulateConnectionLost()` flips it
offline and schedules `goOnline()` 8s later; `retryNow()` (the banner's own button) just runs that early.

Refuses exactly the 6 actions the article names — take, talk-down (mic), siren, strobe, raise, dispatch
— with "Offline · not sent", never queued: `openIncident` (only its not-already-open branch; jumping to
an already-open lane is a local focus change, not a site command), `toggleMic`, `confirmDispatch`,
`setSiren`, `setStrobe`, `raiseIncident` all gained a `refuseIfOffline()` guard in `store.ts`. Halt/
resume aren't in the article's list, so left alone on purpose.

Also finally exercises `VideoSlot`'s `degraded`/`lost`/`connecting` signal states — typed since the 29
Sep video-contract work but never reachable by anything until now (API-CONTRACT.md §7 flagged this
exact gap: "shipping an unreachable, unverified visual state isn't something I'll do without a way to
actually trigger and check it"). `LaneWorkspace`/`PeripheralLanes`/`CameraWorkspace` all override their
camera's own `signal` to `'lost'` while offline, greyscale + a "Paused · offline" tag. `TopBar`'s logo
dot also greys (`.mark.offline`). `shell`'s grid gained its own row for the new banner, sitting above
`EscalationBar`'s row (both can show at once) — explicit rows again, same reason the original comment on
that grid already gives for `EscalationBar` (a `null`-returning banner must not be left to implicit
auto-placement, or the rows below it resize wrong). `CommandPalette` gained a `Prototype` group with the
one simulate command, hidden while already offline.

Verified live via Playwright: triggering it shows the banner, greys the logo and the open lane's video
(`data-signal="lost"`, "Paused · offline" tag); pressing M (talk-down) while offline toasts "Offline ·
not sent" instead of binding the mic; "Retry now" clears it immediately, logo back to normal. Separately,
with `page.clock`: still offline at 7 simulated seconds, back online by 9 — confirms the 8s auto-recovery
without a real wait. Typecheck clean, full suite still 67/67 (no new unit tests this commit — covered by
store.ts's existing pattern of toast-on-refusal, verified live rather than re-asserted in isolation).

**Fifth and last commit: help-article copy + `helpContext()` routing — Part 8 done.**

`helpContext()` (`domain/help.ts`) gained `signedOut`/`locked`/`connectionOffline` inputs. `signedOut`/
`locked` go first and are checked ahead of (and are mutually exclusive with) everything else, since
nothing else can be true while the console itself isn't mounted; `connectionOffline` sits below the
modal-like states but above the queue/camera/escalation banners, since it's console-wide rather than
scoped to one region. `App.tsx` now renders `HelpModal` alongside `SignInScreen`/`LockScreen` too (it
used to live only inside the authenticated console tree) — otherwise F1 toggled `ui.helpOpen` with
nothing mounted to show it.

Content: `help.json`'s `sign-in` and `sign-in-problems` articles were fully rewritten — they described a
password step with Caps Lock warnings and a 5-attempt/15-minute lockout, none of which exist anymore.
`lock-screen` needed two edits, not a rewrite: its idle number (10 → 15 min) and its unlock step (type
your password → enter the fresh emailed code) — everything else in it (why it locks, the While-you're-away
box, "sign in as another operator") already matched what got built. `connection-lost` needed **no
changes at all** — its body already described this exact banner, this exact 6-action refusal list, this
exact "Offline · not sent" wording and the 8-second prototype trigger, because it was the spec this
commit's Part-8-fourth-commit work was built from in the first place.

Also removed the `{{fig:sign-in}}`/`{{fig:sign-in-error}}`/`{{fig:lock-screen}}` figure references from
those three articles' bodies (checked each screenshot first): all three show a literal **Password** field
next to an eye-reveal button, which would now sit directly beside text saying "enter the 6-digit code" —
actively misleading, not just stale chrome (every other help screenshot is pre-v2-rebuild too, an
already-accepted tradeoff of reusing Oleg's verbatim content, but none of those contradict their own
article's text the way a password field does here). `connection-lost`'s figure was kept — it shows older
UI chrome like all the others, but nothing it depicts contradicts the (unchanged) text next to it.
`figures` dict entries and the underlying image files were left in place, just unreferenced, rather than
deleted — nothing to gain from removing them, and they're a natural slot to fill if real screenshots of
these screens ever get taken.

Verified: `help.test.ts` gained 3 cases for the new `helpContext()` priority rules (signed-out beats
everything, locked beats everything except signed-out, connection-lost beats the banners but not a
modal) — 12/12 passing, 70/70 full suite. Live via Playwright: F1 on the sign-in screen opens "Sign in
and choose a desk"; searching "cannot sign in" surfaces the rewritten "Cannot sign in" article; F1 on the
lock screen opens "Console locked"; F1 while the connection-lost banner is showing opens "Connection
lost". Typecheck clean. No console errors beyond the same unrelated favicon 404.

**Yassine's "done when" bar for this point, checked off**: every state reachable and tested (code rules,
lockout, resend timer, idle lock) — `auth.test.ts` (9) plus live verification across all three commits;
nothing reachable without a session — `App.tsx`'s gate; `helpContext()` routes sign-in/lock-screen/
connection-lost/sign-in-problems — this commit, verified live above.

## Part 9 notes (1/N — every close seals a Record)

Per the decision note above (9 Nov): point 2 said every close should seal a Record, not just closes
where a 'report' next-step was ticked; point 4 said `RecordModal` replaces `ReportModal` outright. This
commit is both of those — the data layer and the modal, nothing from History yet (that's its own, later
commit, same "one by one" pacing as Part 8).

`ClosedIncidentSummary` gained `operator: Operator`, set from `shift.operator` in the mock — needed for
History's operator filter later, harmless to add now while touching this type anyway.
`IncidentReport` gained `transcript: TranscriptLine[]`, filtered to the incident the same way `ledger`/
`evidence` already were — the raw data (AI callouts, mic-open/close, ladder/siren/strobe lines) already
existed on `Snapshot.transcript`, it just never reached this bundle before, because nothing needed a
Transcript tab until now.

`RecordModal` reorganizes the exact same report data the old `ReportModal` showed into 5 tabs, matching
the `incident-records` help article's table (Evidence/Timeline/Transcript/Notes/Operator) rather than
inventing a different split. Timeline and Transcript reuse `LaneWorkspace`'s own `.ledger`/`.led`/`.tline`
styling and its `ledgerKindLabel()` helper — this is the same shape of data (a closed-off, immutable
version of the same lane), so it reads the same way, and it was already proven as a pattern there rather
than something new to get wrong. The old "System response" (ladder/siren/strobe/two-way) block and the
summary line (operator/duration/visits) now live under Operator, since nothing else in the tab list
needed them and they're squarely "how/when this operator handled it." Dropped: a SHA-256 hash and a
"viewed by" log (decision note #1 — nothing real to hash, single operator means nothing to log).

`NextStepId` dropped `'report'` entirely rather than keeping it as an inert checkbox — sealing is now
unconditional, so a checkbox that no longer does anything would just be confusing. `CloseoutModal`'s
default `steps` changed from `['report']` to `[]` accordingly; closing with zero next steps ticked is
now the normal path, not an edge case, which is exactly what the live verification below exercises.

Verified live (Playwright): took an alert, closed it with a memo and **no** next steps ticked — the
Record opened immediately anyway. All 5 tabs showed real data for that incident: Evidence (no stills yet
this fast, but the subject-description block populated), Timeline (full event list, "Incident opened"
through the closing-memo line, in order), Transcript (the AI callout and system lines), Notes (the memo
text), Operator (operator/desk, duration, ladder-reached summary). "Copy link" produced a "Record link
copied" toast. Esc and ✕ both closed it. No console errors beyond the same unrelated favicon 404 noted
in Part 8.

Typecheck clean, 70/70 tests passing (no new tests — this step renamed/reorganized data already covered
by existing coverage; `store.test.ts`'s two closeout assertions updated to pass `[]` instead of
`['report']` and read `ui.record` instead of `ui.report`).

Not done yet, deliberately: History list (browsing past Records, filters, search) — next commit.

## Part 9 notes (2/3 — History list)

Per the decision note's point 3: filters are Yassine's own list — **date, site,
priority, operator** — not `COMPONENTS.md`'s older All/P1–P2/Referred segmented filter (that needs an
outcome field this build's `CloseoutModal` never collects). Columns: Closed, Site, Priority, Title,
Duration, Operator. Sort: newest first, same as `closedThisShift` already is. Free-text search over
site name and alert title, alongside the four filters.

Scoped to `server.closedThisShift` — this session's closed incidents, not a separately-persisted,
multi-day store (decision note's scope paragraph: building real multi-day persistence is outside
"frontend and mock data only," and faking several days of history would be inventing records that never
happened).

The real design problem this part had to solve: **re-opening** a Record from History. A closed
incident's live `Incident` object (ladder state, siren/strobe, visit count) is gone the moment it closes
— `MockNocClient.closeIncident` filters it out of `snap.incidents`. `ClosedIncidentSummary` alone isn't
enough to refill `RecordModal`'s tabs (no ledger, no transcript, no evidence). Rather than trying to
reconstruct an `IncidentReport` after the fact from whatever scraps survive, `MockNocClient` now just
**keeps** the one it already built at close time, in a `Map<incidentId, IncidentReport>` (`records`),
and a new `getRecord(incidentId)` client method (`NocClient` interface, both implementations — well,
just the mock for now) returns the cached copy. `store.openRecord(incidentId)` calls it and sets
`ui.record`, same field `submitCloseout` already populates. This is also a more honest implementation of
"immutable" (decision note #2) than re-deriving it every time would be: it's the literal same object,
not a fresh recomputation that happens to agree.

`HistoryModal` (new): filters and search are local component state (`useState`), not store state — a
pure view over data the store already fetched, same reasoning `CloseoutModal`'s local `steps` already
established. Only `ui.historyOpen` (open/closed) lives in the store, since `TopBar` and `CommandPalette`
both need to open it. Reuses `ShiftReportModal`'s `.sr-table-wrap`/`.sr-table` CSS outright rather than a
parallel `.hist-table` — identical visual spec, just with clickable rows (`.hist-row`) that call
`openRecord`. Opening a Record from a History row mounts `RecordModal` *on top of* `HistoryModal` rather
than replacing it — both are independent `.modal-backdrop`s already, so this fell out for free from
mount order in `App.tsx` (`HistoryModal` before `RecordModal`) rather than needing an explicit "return to
History" state machine.

One real bug caught before shipping, not from a failing test: both modals independently listen for
Escape on `window`. With a Record open on top of History, a single Escape press would have fired both
handlers in the same tick and closed both at once — not the "close the top one first" behavior a
stacked-modal Escape should have. Fixed by guarding `HistoryModal`'s own Escape handler: it no-ops while
`ui.record` is set, so Record's Escape handler gets the first press and History's gets the second. Found
by reasoning through the mount-order change above, confirmed with the live stacking check below.

Empty states, per the decision note's §3 (adapted from `COPY.md`): **"No closed incidents yet — Closed
incidents land here with their full record."** when nothing's closed yet at all, and **"No match for
'{q}' — try a different site, title or operator."** when a search narrows the list to nothing. Added one
state the decision note didn't spell out verbatim, for when a *filter* (not search) narrows to nothing
with no query typed: "No incidents match these filters — try a different site, priority or operator." —
same register as the other two, not a new copy voice.

`NocClient.getRecord` + `MockNocClient`'s `records` cache: `src/api/client.ts`, `src/api/mock/MockNocClient.ts`.
`UiState.historyOpen` + `setHistoryOpen`/`openRecord`: `src/store/store.ts`. New: `src/components/
HistoryModal.tsx`. Entry points: `TopBar`'s pills row (next to "Shift report") and `CommandPalette`'s
Navigation group. `src/styles/layout.css`: `.modal.history`, `.hist-filters`, `.hist-row`, `.hist-count`.

Verified live (Playwright): History with nothing closed shows the first empty-state copy; Escape closes
it. Closed two incidents, reopened History via Ctrl+K → "History" (not just the button) — both listed,
newest first, count line "2 of 2 closed". Typed a nonsense search string — "No match for '…'" copy, exact
wording. Set the priority filter to a value that didn't match the one closed incident shown — 0 rows,
filter-only empty copy; set it back to the matching value — 1 row again. Clicked a History row — its
Record opened on top; first Escape closed the Record and left History open underneath; second Escape
closed History. No console errors beyond the same unrelated favicon 404.

Typecheck clean, 73/73 tests passing (3 new: a closed incident's Record carries its operator and can be
re-opened later via `openRecord` with the same data, not a rebuild; `openRecord` on an incident that was
never closed toasts a warning instead of touching `ui.record`; `setHistoryOpen` toggles the modal flag).

All 5 points from the 9 Nov decision note are now built: sealed Record (1), unconditional sealing (2),
History list (3), `RecordModal` replacing `ReportModal` (4), retention confirmed placeholder-only (5).
Not done yet: the `incident-records` help article still describes the old All/P1–P2/Referred filter,
SHA-256 hashing, a "viewed by" log and Export PDF — same gap Part 8 closed out for its own 4 articles,
left open here per README's own "still open" note until this point was actually built. Next commit.

## Part 9 notes (3/3 — incident-records help article + F1 routing)

Completes Part 9. `helpContext()` (`domain/help.ts`) gained a `historyOpen` input, same tier as
`shiftReportOpen`/`settingsOpen` — checked ahead of `closingIncidentId` and everything below it, not a
blocking flow (F1 still works with History open; it's `ui.record` that blocks F1 entirely, same as
`closingIncidentId` and `micConfirm` — `useHotkeys.ts` already refused to even open Help over a Record
before this part existed). Routes to `incident-records`.

`help.json`'s `incident-records` article got a real content edit, not just a routing hookup — same
treatment Part 8 gave `sign-in`/`sign-in-problems`/`lock-screen`. The old body was Oleg's v1 design, not
this build: a left-panel History tab with a `/` shortcut (this build's entry points are the TopBar button
and the command palette); an All/P1–P2/Referred segmented filter (this build's are Yassine's own
date/site/priority/operator, per the decision note); "stills and clip hashed (SHA-256)... exports keep
the hash" and a video clip (no hash, no clip — nothing real to hash against, decision note #1); hour-
grouping and "search reaches back seven days" (flat, newest-first, this-shift-only, decision note's scope
paragraph); "who has viewed the record" (no such log, single operator); Export PDF and "a supervisor can
add an addendum" (both explicitly out of scope). Rewrote the body and trimmed the keyword list
accordingly (dropped `pdf`/`audit`/`/`, added `filters`/`date`/`site`/`priority`/`operator` — the terms
an operator would actually search this on now).

Checked both figures (`history-list.webp`, `incident-record.webp`) before deciding, same as Part 8: both
show the old design closely enough to actively mislead rather than just read as stale chrome — visible
"All 4 / P1–P2 2 / Referred 1" filter chips and outcome badges in one, a visible "Export PDF" button and
the SHA-256 hash line in the other. Both `{{fig:...}}` references dropped from the body; the `figures`
dict entries and image files left in place, unreferenced, same reasoning as Part 8 (nothing to gain from
deleting them, and they're a ready slot if real screenshots of the new screens ever get taken).

One bug caught live, not from a test: with `historyOpen` newly routable, F1 now opens Help *while History
is open* — a state that never existed before this part. `HistoryModal`'s own Escape handler already
guarded against stealing Escape from a Record stacked on top of it (Part 9, 2/3); it didn't guard against
Help doing the same thing, so a single Escape press with both open closed both History and Help in the
same tick. Fixed the same way as the Record case: the guard now also checks `ui.helpOpen`. (This is the
same *mechanism* `ShiftReportModal`/`SettingsModal` already have — independent `window` keydown listeners
with no cross-modal awareness — but those two never got an equivalent bug report because nothing
previously made "browse History with Help open on top" a reachable state; not fixing them here, since
neither is part of this build-plan point and neither regressed.)

Verified live (Playwright): F1 while History is open opens "History and incident records", not the old
body (no "P1–P2" text anywhere in it); searching "date site priority operator" surfaces it as the top
hit with the new filter sentence visible in the snippet; Escape closes Help first, leaving History open
underneath — the fix above, confirmed working. No console errors beyond the same unrelated favicon 404.

Typecheck clean, 74/74 tests passing (1 new: `helpContext`'s `historyOpen` routes to `incident-records`
at the same priority tier as `settingsOpen`, and loses to it when both are true).

**Part 9 is now fully done** — all 5 points of the 9 Nov decision note are built and verified live.

## Part 10 notes (backend contract — docs only, no code)

Full reasoning lives in `docs/API-CONTRACT.md` §15–§17 (new) and its corrections to §2–§4/§12 (existing
sections, not renumbered — §13's own `DECISIONS.md`/code cross-references and `docs/DECISIONS.md`'s own
`§12` reference meant nothing already-numbered could move). Summary for this log:

- **`LaneState`** (§15): the old proposal (`free`/`focused`/`peripheral`/`escalated`/`closing`/
  `handoff-requested`/`closed`) predates Parts 1–9, which is what this pass checked it against instead
  of re-reading the spec. Real model: `free`/`focused`/`peripheral`/`closed`, with escalation as an
  attribute of `peripheral` (not a competing state — `unattendedSince`/`focusedSince` are mutually
  exclusive by construction, so a focused lane can't be escalated), `closing` as purely client-local
  (never server-tracked — the server only ever sees one atomic close call), and `handoff-requested` not
  existing at all (needs a second operator identity, which this single-operator build doesn't have —
  `DECISIONS.md` #6). Found one real loose end while grounding this in the actual code, flagged not
  fixed: `AlertState.closed` is typed but never assigned — closing an incident sets its alert back to
  `'held'`, not `'closed'`.
- **Take next / Raise incident** (§16): "take next" isn't a command — there's no server concept of
  "next," the operator clicks a specific queue row, already `openIncident(alertId)`. `raiseIncident`
  (built Part 7) gets its request/response shape written down for the first time, including the
  severity/insidePropertyLine mapping that makes a hand-picked P1–P4 round-trip correctly through
  `derivePriority` — P4's mapping (severity 3, outside the line) is the one non-obvious row, since
  severity itself only goes to 3.
- **`ServerEvent` list** (§17): the existing 14-event union, unchanged since phase 1, is confirmed
  sufficient through Part 9. All 5 of §4's "anticipated" additions resolve to "not needed," each for a
  specific reason (escalation is client-computed from a timestamp already on `Incident`; video-signal
  folds into `camera.updated`; a connection-lost event is a contradiction — a dead socket can't push an
  event about itself; session changes are request/response in this build, nothing listens for them).

Also corrected real drift found while this section was open anyway: §3's "anticipated" command list
named 4 commands as unbuilt; 3 were already shipped in Parts 2/6/7 (`acknowledgeEscalation`,
`confirmDispatch`, `raiseIncident`) and never got moved into the main table — only hand-off is genuinely
still open. `resumeLadder` (Part 1) was missing from the table entirely. §2's REST sketch gained the 5
endpoints those need. `docs/DECISIONS.md`'s Auth row was still marked "Documented… Blocked" — corrected
to "Done" (it shipped as Part 8, 6 Nov; the row just never got updated when that landed).

No code changed, so no typecheck/test/live-verification section — this point's own definition of done is
the three written artifacts `V2-BUILD-PLAN.md`'s Part 10 row names, all grounded in what Parts 1–9
actually built rather than re-asserting the pre-build `STATES.md` proposal.

**Part 10 is done.** Every part of the original v2 build plan (1 through 10) is now complete.

## Bug fix, 23 Nov: a closed alert went back to Held and could reopen

**First of Yassine's post-approval tasks** (23 Nov message, which also approved Parts 1–10). The Part 10
loose end, `AlertState.closed` never assigned, turned out to matter. Yassine's repro: take an alert,
close it, open Held. The closed alert sat there next to the real held ones, and clicking it opened a new
lane with the ladder armed ("Next in 29s"), so talk-down then siren would fire on an incident that was
already closed.

Root cause: `MockNocClient.closeIncident` set the alert to `'held'`, and `openIncident` never looked at
the alert's state (only at whether a lane for it was already open, which after close there isn't).

Fix, two lines of behaviour:

- `closeIncident` sets the alert to `'closed'`. Nothing in the UI needed changing for it to leave the
  queue: `Queue.tsx`'s tabs, `alertsForTab` and `alertCounts` already only knew `new`/`working`/`held`,
  and the command palette only lists `new`. History was already reading `closedThisShift`.
- `openIncident` refuses a `closed` alert with `INVALID_STATE`, checked before `LANE_LIMIT` so the
  refusal is about the alert, not about how many lanes happen to be open. The store's queue-row path
  turns it into a warning toast, not the lane-limit refusal banner.

Tests (`store.test.ts`, "closed alerts"): state is `closed` after close; absent from all three tabs and
every count while still in `closedThisShift`; reopen refused with `INVALID_STATE` both straight on the
client and through the store, with no lane opened and the warning toast shown. All three fail on the old
code and pass on the new. The existing close test's name ("...and holds the alert") was itself
describing the bug, renamed.

Contract: `docs/API-CONTRACT.md` §15a (new, the alert transition table), plus §3 and §5 pointers.

## Contract completion, 24 Nov (Yassine's point 2)

Yassine's 23 Nov goal: "one document the backend can be built from without reading the code."
`docs/API-CONTRACT.md` §2 was a bare endpoint list that skipped the 5 auth endpoints, `getRecord`,
`holdAlert` and `requestDeskPage`. It's now the full reference:

- **§2a conventions.** The response body is the `Result<T>` the client already uses, literally, so the
  HTTP client will need no translation layer. HTTP status per error code (for proxies and logs; the
  client reads `error.code`). Idempotency-Key on take/close.
- **§2b auth, §2c state/records, §2d commands.** One row per `NocClient` method: body, value, errors,
  then the behaviour a backend has to copy. All read off `MockNocClient`, not the spec. Checking each
  claim against the code caught two mistakes in my first draft (halting a non-running ladder isn't a
  pure no-op, it still marks the incident operator-owned; and I'd written a "new code replaces the old
  one" rule nothing in the code or decisions says).
- **§2e session transport**, marked as a proposal: the mock has no token, so nothing decides it yet.
  Cookie, socket authenticated on upgrade, two new codes (`UNAUTHENTICATED`, `BAD_REQUEST`) not added
  to the type until the HTTP client can produce them. Needs Yassine's confirmation, or the Lionston flow.

Two real corrections, not just moves: `setFocus` is a server command (the old §3 said desk-local, but
it's where attended time and `unattendedSince` live), and `bindMic` is `POST /api/mic` (releasing has no
incident id for the path). §5 now lists every code with its endpoints, and resolves its three old
"anticipated" codes as not needed.

**Appendix A** carries `src/api/types.ts` verbatim. `src/api/contract.test.ts` keeps it honest: one test
fails if the appendix differs from `types.ts` (`npm run contract:sync` refreshes it), another fails if
any `NocClient` method has no row in §2. Both checked to fail on purpose before committing.

## Real transport, 24 Nov (Yassine's point 3)

Done when: the full flow works over http against the stub, and stopping/restarting the stub shows the
banner, then resyncs without a page reload. Both verified live in Chrome, plus 5 tests over the wire.

- **`HttpNocClient`** (`src/api/http/`): `NocClient` over `API-CONTRACT.md` §2. Bodies are already
  `Result<T>`, passed through. No response, or a non-`Result` reply (Vite's proxy answering for a dead
  stub), becomes `NETWORK_ERROR`. Take/close carry an `Idempotency-Key`, reused on up to two retries.
  The event socket is the connection: it reports offline/online and reconnects with backoff.
- **`server/stub.ts`** (`npm run stub`): one `MockNocClient` behind every §2 endpoint, with §2e's
  cookies, socket auth on upgrade, and §6's idempotency replay. Session tokens are HMAC-signed rather
  than stored, because a restarted stub has to accept the browser's existing cookie, or "resync without
  a reload" can't happen at all.
- **Store**: `VITE_NOC_API=http` (`npm run dev:http`) makes it connect after the desk pick (the snapshot
  needs a session) and drop state on sign-out. `App` now checks auth before waiting on a snapshot, or
  sign-in would never render. The banner follows the real socket and clears only once a fresh snapshot
  is in. "Retry now" skips the backoff. Mock mode is unchanged (checked live: zero `/api` calls, the
  palette's simulated outage still works).

**Bug the over-the-wire tests caught, before any live run:** the HTTP snapshot came back before the
WebSocket finished opening, so events emitted in between were lost. The first take after sign-in never
showed up. The mock hid it because its subscribe is synchronous. Fixed: with a real connection, the store
waits for the socket's first open and takes the snapshot then, the same order every reconnect uses.

Live run (Chrome, against `npm run stub` + `npm run dev:http`): sign-in, take, close, Record, History,
all over http. Stub stopped → banner in 3 ms, take refused "Offline · not sent". Stub restarted →
banner cleared in ~0.3 s, a `window` marker proved no reload, the queue showed the restarted stub's
fresh shift, and a new take arrived over the new socket. No non-2xx responses, no page errors.

Not done, deliberately: an application-level heartbeat. A stub that's killed closes the socket at once,
but a half-open connection (a network cable pulled) would only be noticed when TCP gives up. `STATES.md`
§10 wants a heartbeat timeout for that; it needs a server-side ping message the contract doesn't have
yet, so it's flagged here, not invented.

## Real video in VideoSlot, 25 Nov (Yassine's point 4)

`VideoSlot` plays a go2rtc WebRTC stream when the camera has a stream URL, keeps the placeholder when
it doesn't, and maps the player onto `connecting`/`degraded`/`lost`. Details in `API-CONTRACT.md` §7a.

- **`Camera.streamUrl?`/`subStreamUrl?`** (contract). The mock sets them only when given a go2rtc
  (`VITE_GO2RTC_URL`, or `NOC_GO2RTC_URL` for the stub), and never for the offline camera.
- **`useGo2rtcStream`**: SDP offer → go2rtc's `/api/webrtc` → answer, then reads `framesDecoded` every
  500 ms. **`domain/video.ts#classifyPlayer`** turns that into a state, with `STATES.md` §5's thresholds
  as constants. Pure, 8 tests on the exact boundaries.
- **The shown signal is the worse of the server's and the player's**, so a fault the server knows about
  isn't hidden by a stream that happens to decode, and vice versa.
- **`video/go2rtc.yaml`** plays one file, looped (a custom ffmpeg input template: go2rtc's own file
  input plays once and stops), as every camera, plus a `slow` 2 fps feed for testing `degraded`.

Tested live, Chrome against go2rtc 1.9.15 + ffmpeg 8.1.3 with a generated test-pattern clip:

| Check | Result |
|---|---|
| Focused lane (cam 07) | `connecting` → `live` in ~6 s cold, 1280×720, playing, detection box over the picture |
| Lane card (cam 05) | sub stream, `live` |
| go2rtc stopped | `lost` after ~5 s ("Paused · offline"), retry 3 s later |
| go2rtc back, cam 07 at 2 fps | reconnected into `degraded`, stable (no flapping over 3 s) |
| Normal feed back | `live` again, no user action |
| Offline cam 19 | no URL, no `<video>`, placeholder |

Not done, flagged: the ~6 s to first picture on a cold stream. I haven't broken it down; the likely
parts are go2rtc starting ffmpeg, waiting for the next keyframe (every 2 s in the test clip) and the
non-trickle ICE wait. Worth measuring against real cameras before tuning anything. The camera wall's
tiles are still placeholders: 10 simultaneous streams is a bandwidth decision (sub streams? snapshots?)
that isn't mine to make.

## Scale check, 26 Nov (Yassine's point 5)

Full write-up, method and every number: `docs/PERFORMANCE.md`. Summary:

- **Fixture** (`src/api/mock/loadFixture.ts`): seeded, deterministic. 48 cameras, 200 alerts, 3 lanes,
  bursts of 0/50/200 events per second. Available in the browser mock (`VITE_NOC_FIXTURE=load`) and over
  the wire (`NOC_FIXTURE=load npm run stub`).
- **Measured** in a production build with React's profiling build (`npm run perf:build`), headless
  Chrome at 1× and 4× CPU, 20 s windows with simulated operator activity.
- **Three problems found and fixed:**
  1. `useNow` gave every clock its own timer: ~170 timers meant ~60 commits/s at idle. Now one shared
     clock per interval: 8–9 commits/s.
  2. The focused lane and the queue re-rendered everything on any change (clock tick, keystroke, any
     event). Now memoised logs, rows and sorting, and the note field holds its own draft. Lanes 341 → 116
     ms and Queue 220 → 119 ms per 20 s at 4× stress.
  3. Over the WebSocket every event was its own commit (the synchronous mock hid this): 8 fps at 4×
     stress. The store now applies events once per frame (`coalesceEvents`). Back to 56 fps, ~10
     commits/s at any event rate.
- **Open, not fixed:** lane logs and transcript are unbounded (linear growth, visible in a 2-minute soak
  at 200/s). Windowing the log is the fix if real traffic gets near that. The real event rate is the
  number to get from the backend team.

The measuring driver (Playwright) isn't committed: it would add `playwright-core` as a dev dependency,
which I've asked about rather than done.

## Polish, 27 Nov (Yassine's point 6)

### One Escape stack for every modal

Every modal had its own window `keydown` listener, so with two open, one Escape closed both: Help (F1)
over Shift report or Settings, the palette over anything, Help over the camera view. History had the
only fix, by naming the two modals that could sit above it (Part 9). The dispatch confirm ignored Escape.

`useEscapeLayer(active, onEscape)` (`src/hooks/useEscapeLayer.ts`): a layer joins one shared stack when
it opens; a single capture-phase listener gives Escape to the top layer only. Each layer still decides
what Escape means for itself (Closeout: the discard confirm first; Help: the lightbox first). The handler
is read through a ref, so a re-render never moves a layer up the stack. All 12 Escape handlers moved
onto it, History's special case included, and the dispatch confirm now cancels on Escape.

Verified in Chrome with 8 stacked scenarios (25 checks): all pass on this branch. The same script run
against `main` fails 6: both layers closing at once, and the dispatch confirm staying open.

### Real screenshots for the 5 help articles

`sign-in`, `sign-in-error`, `lock-screen` (dropped in Part 8: they showed a password field) and
`history-list`, `incident-record` (dropped in Part 9: old filter chips, Export PDF, a hash line) are back
in their articles, in their original places, taken from the current screens: headless Chrome against
the mock, 2× pixel density, WebP. Each figure's hotspots are computed from the live elements' positions
rather than placed by hand, and checked in the real Help lightbox (screenshots of each). The old image
files were overwritten under the same names; they were unreferenced since Parts 8–9.

### Two small bugs found along the way

- **Lock screen never sent a code when locked within 30 s of signing in.** Its automatic send hit the
  resend cooldown, and the screen said "Sending a fresh code…" forever. It now shows a countdown and
  sends when the cooldown ends, which is what the lock-screen article promises.
- **Record said "1 stills".** Now uses `plural()`.

Not changed, noted: History and the Record show times as UTC (`at.slice(11, 16)`), while the top bar's
shift clock is local. That's `API-CONTRACT.md` §9's open time-and-locale question, not a point-6 item.

### Time display, 30 Nov (follow-up to the note above)

Done, as `API-CONTRACT.md` §9 recommended: **site time for what belongs to a site, desk time for what
belongs to the shift.** Before this, every timestamp showed the UTC digits of its ISO string, so an
incident closed at 10:29 on the top-bar clock (Toronto) showed as 15:29 in History.

- **New optional `Site.timeZone`** (IANA). The mock's and the load fixture's sites are all in Ontario, so
  they carry `America/Toronto`. **The backend needs to send it.** Without it, times fall back to desk time.
- **Site time:** lane timeline, transcript, evidence, the Record, History (rows and date filter), Shift
  report rows. **Desk time:** top-bar clock, incidents-by-hour chart, "Desk N paged at".
- **Zone labels appear only when they'd be needed.** History and Shift report rows and the Record's
  "Opened" line add `EST` and similar, and the lane header shows "Site time EST", only when the site's
  zone differs from the desk's at that instant.
- **Deliberate consequence:** with a desk in another zone, the hour chart (desk hours) and the table rows
  under it (site times, labelled) don't line up hour for hour. The chart is about the operator's shift.
- All formatting is in `src/domain/time.ts` (cached `Intl` formatters, 4 tests). `closedByHour` takes
  a zone so its test no longer depends on the machine's zone.
- Checked in Chrome with the desk in Toronto (no labels, times match the clock), UTC and Tokyo (site time,
  labelled EST), and Guayaquil (same offset as EST in winter, so correctly no label). In every zone the
  History date filter keeps the row whose date it shows.
