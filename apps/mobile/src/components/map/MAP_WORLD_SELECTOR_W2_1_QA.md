# W2-1 Map World Context Selector QA

## Scope
A compact selector on the existing Map chrome activates the account-scoped World preference using the existing Redux thunk. It leaves onboarding, map viewport, spatial lens, discovery query parameters, authorization, and realtime subscriptions unchanged. The Fusion link opens the account editor.

## Acceptance / manual QA
- [ ] Selector appears in regular builds for a hydrated account. Open Combine two Worlds and verify Back returns to Map.
- [ ] Modal lists the existing registry IDs, labels and palette symbols.
- [ ] The checkmark stays on the active World. The highlighted row and suggestions follow the preview.
- [ ] Closing or using Android Back discards the preview. Reopening shows the active World.
- [ ] Only Apply persists the preview through the existing activateWorldMode thunk and closes the modal only on success.
- [ ] Persistence failure remains in Redux error state and the modal stays open.
- [ ] Selector hidden until hydration and ownership match. Changes and dismissal disabled while saving.
- [ ] Account switch cannot activate using stale account ownership.
- [ ] Map camera and selected entity remain unchanged after World switch.
- [ ] Spatial lens remains unchanged.
- [ ] No new discovery requests/socket subscriptions introduced by selector itself.
- [ ] Screen reader labels and 44dp minimum trigger/close target.
- [ ] Small-screen layout checked on Android.

## Constraints
World modes are decorative context in this release. This selector must not change visibility, privacy, trust, ranking, permissions, feature entitlement or backend authorization.
