# NEXUS onboarding and Many Worlds QA

## Three-step entry

The orbital splash is automatic. Count screens requiring a decision, not taps, keyboard actions or server loading states.

1. Sign in or create an account on the same screen. Email registration retains DOB and the QA password confirmation.
2. With automatic account checks, set up profile, origin and visibility. When age or Terms require action, use the restricted account screen instead. Confirm age before rendering Terms. Keep each decision explicit.
3. Choose interests (minimum three) and goals (minimum one). If the previous step required account checks, profile and visibility are on this page as well. Save to open the existing five-tab app on Map.

QA adds optional photo and bio to profile, and labels, world choice and live review to the preferences page. These are sections, not additional routes. The final action requires a valid world and complete profile. Labels stay private and account-scoped on the device. World selection does not modify visibility. On a failed save, keep the draft available for retry.

Completed accounts skip setup. Deferring Terms permits restricted browsing only. The optional phone verification prompt waits for profile completion.

## Scope and launch

- Active only when the existing build-time `NEXUS_WORLDS_QA=1` is set. Only the extra Many Worlds sections require this flag.
- For a real-device QA build use the dedicated Android Worlds QA workflow and an independently approved isolated API host. The QA package must remain distinct from the Play app. Do not use the public backend for this test.
- For a local Metro session, set `$env:NEXUS_WORLDS_QA='1'` before starting Metro, with an authorized local/isolated API configuration; reset Metro cache when changing build flags. Never copy production secrets into a build.
- The concept's Apple/Facebook buttons are not shown because the current app has no verified corresponding providers. Existing Google sign-in and password recovery remain available. The concept's artwork is a visual reference, not a pixel-complete restyling.
- No backend schema, migration, production feature flag, release artifact or deployment change. Labels currently do not change discovery/ranking, and cross-device label sync is outside this iteration.

## Acceptance

- Test automatic checks and manual age/Terms decisions. Verify the three-screen limit, retained choices on Back, disabled submission for incomplete input and retry after a failed save.
- Returning completed account goes directly to Map (existing pending world selection, if any, remains distinct).
- Test password mismatch, account switch, failed owner profile fetch, failed profile save, user scope isolation, photo picker cancellation, and explicit private visibility.
- Keep Android native/runtime and connected-backend verification separate from Jest and TypeScript results.
