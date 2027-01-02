# NEXUS Worlds 2.0 — Mobile acceptance and device QA

Historical implementation baseline: [PR #1147](https://github.com/ValentinGanchevA1/general/pull/1147). Historical Fusion source: [#1198](https://github.com/ValentinGanchevA1/general/pull/1198), open draft; see [QA checklist](../worlds/W2-6-ANDROID-QA-CHECKLIST.md).

## Release safety

- Regular mobile builds expose optional World Modes and World Fusion after account checks. Leave NEXUS_WORLDS_QA unset. The separate QA build retains its own package, API configuration and walkthrough.
- World selection is a local, account-scoped preference. It does not grant trust, identity verification, subscription entitlement, visibility or access.
- Appearance controls decorative accents. Discovery controls local suggestions and search hints. Only an explicit second action may switch the map lens.
- World accents are dark-appearance-only until every palette is separately contrast-validated for light appearance.
- Keep semantic discovery/action, trust, verification, privacy, danger, success and premium colors unchanged.
- Do not capture or commit screenshots with real precise locations, private avatars, identifiers or tokens.

## Regular build acceptance

- Sign in with QA flags off. Complete normal setup and reach Map without a World decision.
- Open World on Map or World Fusion in Settings. Preview a pair, leave and reopen. Only Apply Fusion saves it.
- Combine Pathfinder appearance with Bazaar discovery. Verify the marketplace hint and unchanged lens. Restart, switch accounts and return. Confirm local isolation.
- Open Opportunities explicitly from a saved pair. Verify custom filters, active searches and non-default lenses prevent the shortcut. Confirm the camera does not move.
- Remove Fusion and select Nexus to restore the default appearance and hints. The current lens remains under manual control.
- On Android and iOS, check small screens, large text, light and dark modes, screen reader labels, Back and persistence failure. Record device results separately.

## Adaptive Worlds on regular builds

- Open World Modes. Suggestions start off. Enable to use only the current account's loaded interests and goals. Check Explore area + Travel suggests Pathfinder. With no matches, expect an activity prompt.
- Select Unwind and check the reason and Sanctuary preview. Opening the portal clears the temporary inputs. Cancel restores the active world. Only explicit activation changes appearance.
- Turn off and re-enable, leave and reopen, then switch accounts. Confirm no previous activity choices survive and no other account's profile contributes. No new storage, network requests, location access or first-run step.

## Living Worlds on regular builds

Each hydrated account gets a dismissible welcome on the main Map when vertical space permits. Appearance sets the artwork and shortcut. The secondary Fusion choice still controls discovery hints. A tap opens a destination without submitting an action.

- Check all ten Worlds. Compare Dawn (05–09), Day (09–17), Dusk (17–21) and Night (21–05) in the portal. These fixed device-local hours require no location. Preview changes must stay local.
- Return from the background after a boundary or time zone change. Verify the welcome updates, stops animating offscreen and respects Reduce Motion. Dismiss it and check search, weather and alerts remain aligned.
- Check dark Google Maps highway, park and water colors. On MapLibre check regular point outlines. Provider URLs, entity fills, selection, saved places, labels and camera must stay intact. Light and PROTOS map styles retain their original colors.
- Check small screens, large text, open sheets, account switching, screen readers and offline use on physical devices.

## World Portal on regular builds

Open Settings → World Modes → Open World Portal. The first-run picker keeps the card view.

- Try all ten targets. The indicator should take the shorter arc across the boundary between Sanctuary and Nexus. Below 260 logical pixels of available width, check the compact grid instead.
- Explore Map, Experiences, Opportunities, Connections and Identity in the sample preview. Check that the selected appearance changes while the saved Fusion discovery choice stays intact. The preview must not mount the real map, query location, fetch messages or navigate.
- Cancel and confirm the original World is still active. Switch accounts while previewing and check that the draft disappears.
- Activate another World and check that the transition starts after storage succeeds. Verify the selected World on reopening Settings. Simulate storage failure, retry and confirm the account remains usable.
- Repeat on a small screen with large text, screen reader and Reduce Motion. Check that the selected World is announced and the motion is skipped.

## World artwork on regular builds

- Compare all ten World cards with their previews. Check distinct icons, gradient backgrounds and line illustrations. Previewing a card must leave the saved appearance unchanged.
- Choose Pathfinder appearance and Bazaar discovery. The map controls, Trending nearby, Discover, Pulse, Connections and Identity should use the Pathfinder compass and terrain where artwork is shown. Bazaar supplies the discovery suggestion and its own Fusion preview.
- Verify that illustrated surfaces never intercept touches or create extra accessibility targets. In light mode use neutral theme inks. Verify legibility with large text.
- Switch Worlds quickly, then repeat with Reduce Motion enabled. Check that the old artwork disappears, animation stops, and the map camera and semantic marker colors remain unchanged.

## World shortcuts on regular builds

- With Nexus and no Fusion, Connections shows the original introduction. No personalized shortcuts appear.
- Select Pathfinder and open Discover. Check that the shortcut opens Saved Places only on tap. In Identity, use Customize World Fusion to add Bazaar.
- On Pulse, verify the Pathfinder + Bazaar shortcut opens Marketplace. On Connections, try Diplomat discovery and confirm that the shortcut opens suggestions without sending a request.
- Switch between Map, Experiences and Opportunities. Search hints follow the chosen lens. Custom layers use neutral copy. World changes must preserve the camera, query, filters and active lens.
- Switch accounts and check for stale labels. With Reduce Motion on, World changes are immediate. In light mode, labels use the theme text color. Check large text and screen readers on a device.

## Historical first-run acceptance (experimental flow only)

| ID | Procedure | Expected |
|---|---|---|
| ONB-01 | Fresh email/password registration | Account is registered; only that account receives a first-run marker |
| ONB-02 | Complete Profile Creation | World Selection is the next screen |
| ONB-03 | Preview all 10 worlds | Preview changes only local screen state; no preference is saved |
| ONB-04 | Activate Sanctuary | Preference is written before the marker is removed; WorldSelection remains mounted through the Sanctuary portal, then Main replaces it |
| ONB-05 | Skip World Selection | NEXUS is selected; route remains mounted through its portal; Main replaces it afterwards |
| ONB-06 | Simulate AsyncStorage write failure during selection | No false saved state; user can continue with NEXUS for this session |
| ONB-06A | Simulate marker cleanup failure after World preference write | Selection succeeds in-session; marker remains and safely reoffers selector on later launch |
| ONB-07 | Sign into an existing account with no first-run marker | Goes directly to Main; no forced onboarding |
| ONB-08 | Two accounts on one device | Account B never sees account A's in-memory or persisted mode |
| ONB-09 | Force-close and relaunch after activation | Correct account's stored World is restored before decorative accents are applied |
| ONB-10 | Open Settings → Appearance → World Modes | Existing account can preview and switch Worlds |

## Visual integration acceptance

| ID | Procedure | Expected |
|---|---|---|
| VIS-01 | Select a World in dark appearance | Active tab halo and indicator use that World's decorative accent |
| VIS-02 | Inspect Map search while focused | Search focus remains the semantic discovery color |
| VIS-03 | Inspect idle Map search and locate control | World accent may tint only the neutral border |
| VIS-04 | Inspect Trending card | Only card border receives World accent |
| VIS-05 | Open Discover | Hero border/glyph/eyebrow reflect active World; discovery actions retain their semantic colors |
| VIS-06 | Open Identity | Hero glow/eyebrow and World chip reflect active World |
| VIS-07 | Change World from Identity chip | Opens the same World Modes account route |
| VIS-08 | Switch device to light appearance | World accents fall back to the established light theme |
| VIS-09 | Switch accounts during app use | Previous account's World accent disappears until new account hydration completes |
| VIS-10 | Inspect trust, verification, privacy, danger and premium states | No World palette overrides semantic state or PROTOS NEXUS entitlement |

## Accessibility and regression

- TalkBack/VoiceOver announces World card name, subtitle, selected/active state and activation/skip actions.
- After activation or Skip, the portal label matches the persisted World; the route to Main occurs once only after the transition.
- With Reduce Motion enabled, the portal expansion is skipped and navigation continues immediately; no splash/launch timing token is changed.
- Portal motion preference lookup defaults to reduced motion on timeout/error and does not alter cold-start motion telemetry.
- Text scaling does not clip the 2-column selector or footer actions.
- Touch targets remain at least 44 dp/pt.
- Reduce Motion leaves selection fully usable; decorative World accents do not require motion.
- The five visible tabs remain Map, Experiences, Opportunities, Connections and Identity.
- Experiences and Opportunities remain lenses on the existing single Map instance.
- No new viewport query, map remount, location permission, API, database table or Socket.IO event is introduced.
- Existing deep links and legacy route redirects remain intact.

## Splash / portal acceptance — tracked separately

The existing Radiant Eye launch is retained. Do not alter animation timings from subjective review alone. Repeat the applicable historical [#669 calibration matrix](https://github.com/ValentinGanchevA1/general/issues/669) on the current physical Android candidate before changing splash choreography. #669 was closed as not_planned on 2026-11-25; no calibration pass follows from closure.

- 10 cold starts with full motion and 5 with Android Reduce Motion.
- Validate native frame/no flash, ray → eye → orbit → entity → NEXUS composition.
- Exercise location permission granted, denied and never requested.
- Exercise cold/warm map readiness, app background/resume during entrance and spatial handoff.
- Record Sentry launch segments and p50/p95 before tuning animation constants.

## Evidence required before merge

- CI: mobile lint, typecheck, Jest, backend checks, CodeQL, Semgrep and Android Release APK.
- Android physical-device record: device/OS/build SHA and pass/fail per applicable row.
- iOS simulator/device record when available.
- Redacted selector, Map, Experiences/Opportunities lenses and Identity screenshots; legacy Discover is not a visible tab.
- Explicit product review of world labels and visual treatment.

A green CI or a successful Release APK build alone is not physical-device QA.
