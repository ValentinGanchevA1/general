# PORTAL-03 — Event Entry device QA

Feature is development / isolated Worlds QA only; PORTAL-02 (#1046) is merged. #1048 targets master. Open an event
marker on the existing Map; select **Explore Portal**; verify that the existing
EventDetail route shows the Portal banner while a normal EventDetail deep link
still uses its original presentation.

## Required scenarios

| Scenario | Expected result |
| --- | --- |
| Upcoming public event | Status Upcoming; RSVP untouched until user presses Going / Maybe / Declined |
| Started, no end time | Status Started, **not Live**; do not suggest physical presence |
| At capacity, viewer not going | Going disabled; Maybe and Declined remain available |
| At capacity, viewer going | Existing Going state preserved |
| Ended with valid end time | All Portal RSVP changes disabled; event details remain viewable |
| Bad or reversed schedule | Unavailable schedule; Portal RSVP disabled |
| Private, blocked, deleted, or missing event | Uniform Portal unavailable; no title, organizer or attendees leaked |
| 401 | Sign in required; no private metadata |
| Offline or server timeout | Generic retry state; no stale detail rendered or mutation attempted |
| Failed RSVP / capacity race | Safe error text; current confirmed RSVP unchanged; refresh available |
| HTTP 409 `event.ended` / `event.full` | Distinct messages; re-fetch authoritative event details and status |
| RSVP returns 401/403/404 after initial detail load | Cached title, organizer, and attendee metadata disappear immediately |
| RSVP while event detail is refetching | Action disabled until the authoritative refresh completes |
| Explicit Share to Pulse | Never triggered by Enter Portal or RSVP; remains separate opt-in |
| Legacy EventDetail entry | No Portal banner or Portal-only restrictions |
| Screen reader | Portal status is a header; RSVP buttons announce selected/disabled |
| Reduced motion | Existing reduced-motion and sheet behavior preserved |
| Return to map | Same map instance; selection and camera restoration verified |
| Production bundle | `PORTAL_EVENT_PREVIEW_ENABLED` false; original event sheet remains |

## Correct Android build for isolated Portal testing

The existing Worlds QA workflow (#1163) can exercise Portal only from a commit containing this gate change. Use `com.g88.qa` with `NEXUS_WORLDS_QA=1` and verified isolated API/DB/Redis/provider credentials; see [NEXUS_WORLDS_QA_BUILD_RUNBOOK.md](NEXUS_WORLDS_QA_BUILD_RUNBOOK.md). Do not dispatch against production. A normal Play Release APK must keep Portal disabled.

**Do not use** the successful `Release APK (sideload)` artifact from #1046 to
test Portal. That workflow executes `assembleRelease`, whose embedded JS has
`__DEV__ === false` and does not set the QA gate; Portal is therefore off.
An APK installing successfully does not establish Portal functional QA.

Use the checked-out `feat/portal-event-detail-entry-states` branch and a
local React Native **debug** build connected to Metro:

```bash
pnpm install --frozen-lockfile
pnpm --filter @g88/shared build
adb devices
adb reverse tcp:8081 tcp:8081
# Terminal 1 (leave running):
pnpm --filter @g88/mobile start
# Terminal 2:
pnpm --filter @g88/mobile android
```

This requires Node >=22.13, Android SDK, platform tools, an authorized USB
debugging device and a reachable **development** API configured for that
device. React Native debug builds rely on Metro; an independently installed
release APK does not. Verify the app indicates development mode and the
`NEXA / EVENT PORTAL` sheet is visible. Never put live credentials in test
logs or commit device-specific `.env` files.

On a Huawei device without Google Play Services, a Google-maps-backed surface
can be a separate environment blocker. Log this explicitly rather than treating
a blank map as a Portal regression; validate on a supported second Android
device and iOS as well. Production builds must continue to render the legacy
event sheet and unchanged map behavior.

## Physical-device smoke

- Android: verify on a phone with small display, TalkBack, large font, and
  offline/online transitions.
- iOS: verify VoiceOver, Dynamic Type and return-to-map behavior.
- Use **two accounts** for block and event-visibility transitions; revalidate
  details after access is revoked. No private detail should remain on screen.

## Backend follow-up

#1056 is already merged: the backend rejects RSVP changes after a known event end. Validate the server policy with the actual isolated API; UI-only checks are not authorization.

## Release gates

No change to production feature flags, Google Play configuration, database
migrations, event endpoints or Socket.IO rooms. PORTAL-02 #1046 is merged. Keep this PR Draft until fresh CI and device QA pass.

## Additional hardening acceptance
- During Portal refresh, hide stale metadata and actions until the authoritative response completes.
- Share to Pulse remains explicit; 401/403/404 hides cached details, other failures show fixed copy and refresh.
- SonarCloud previously reported six new issues and 0% new-code coverage despite a passing gate. Exact findings and LCOV import need independent inspection; do not mark resolved based on green CI alone.


## MW-P0.2 regression additions
- Reverse GET completion order: a newer 401/403/404 must not be overwritten by a late successful detail response. Only the newest request may clear loading or update detail.
- Invalidate child reads during detail refresh; do not request polls/questions until the latest detail succeeds. Leave the existing event room on access denial.
- Route/account changes remount local detail state. Verify with two accounts on the same event, including pending RSVP/share completions.
- Explicit Pulse share: both update and fallback queries exclude either direction of a host block. Inaccessible events return the same not-found result; no broadcast.
- For Portal, show Share to Pulse only while the authorized public Going event is upcoming, including the exact start boundary. No automatic share.
- Unit/regression CI and connected device/SQL evidence are separate gates; no device or real database acceptance asserted by this change.
