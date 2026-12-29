# NEXUS — Play Console closed-testing and production checklist

> **Current readiness snapshot (2026-12-04):** [NEXUS Google Play release gate](qa/NEXUS_PLAY_RELEASE_GATE_2026-12-03.md). Production is **NO-GO**. Exact owner-approved Terms v1.0 hosted bytes are verified. PR #1188 is merged. Staging migration 0079 and runtime parity remain open.
>
> **Scope:** owner-side Google Play Console steps for shipping **NEXUS** while preserving Android package `com.g88`.
> Background: `DEPLOY.md` → "Mobile release". Store copy: `docs/play-store-listing.md` and `docs/play-release-notes.md`.

**Evidence checkpoint (4 Dec 2026):** [Closed testing – Alpha release 2](https://play.google.com/console/u/0/developers/7979767954237794759/app/4973636174477114914/tracks/4700188876323504579/releases/2/details) serves version code 13 (1.0.1). Play's maximum uploaded code was 13. The original Play AAB matched [Actions build #13](https://github.com/ValentinGanchevA1/general/actions/runs/45887520833) by SHA-256. The Play-signed universal APK passed sign-in, map, Photos and Storyline thumbnail smoke checks when sideloaded on Huawei Nova 11. Standalone StoryViewer, Play Store delivery, and final release sign-off remain open.

---

**2026-12-10 — owner-provided Play Console screenshot:** the NEXUS `com.g88` Production access panel marks “Publish a closed testing release” and “Have at least 12 testers opted-in to your closed test” complete. The 14-day continuous opt-in requirement remains incomplete and Apply for production is disabled. The exact tester count, qualifying period start date, current track/version and actual tester engagement were not shown; the December 4 Alpha artifact baseline is unchanged as the last documented version. This is screenshot-reported operational evidence, not independent live Console verification or release sign-off.

## 0. Before you start — have these open

- [ ] Google account used as the **Play developer** (personal or organization).
- [ ] **Google Cloud Console** project that owns `GOOGLE_MAPS_API_KEY_RELEASE`.
- [ ] `docs/play-store-listing.md` (NEXUS name, short/full description, Data Safety notes).
- [ ] `docs/play-release-notes.md` (tester-facing release notes).
- [ ] Privacy policy URL: `https://g88-legal.onrender.com/privacy` — verify it loads and visibly says **NEXUS**.
- [ ] Issue #592 — follow the no-automatic-publication procedure in `docs/legal-review/NEXUS_TERMS_PUBLICATION_GUIDE.md` for future revisions. Owner-approved Terms v1.0 is already published; external counsel sign-off was waived, not performed. Verify current runtime hash/version, migration 0079 and signed-device enforcement. Public HTTP reachability is separate from content and runtime acceptance.
- [ ] Physical-device NEXUS release audit on current candidate (historical #580 closed as not_planned, not passed).
- [ ] Tester email addresses (Google Group or explicit list).

---

## 1. Register / verify the developer account

- [ ] Play Console → create or verify the developer account using the ownership model you intend to keep.
- [ ] Complete any identity/contact requirements shown by Play Console.
- [ ] Keep ownership/recovery access separate from release automation credentials.

## 2. Create or verify the Play app identity

- [ ] Play Console → **Create app** if the app does not already exist.
  - App name: **NEXUS**.
  - Default language: choose the launch-market default.
  - App type: **App**.
  - Pricing: according to the actual launch model.
- [ ] Preserve package/application id **`com.g88`**. It is a compatibility identifier, not the public product name.
- [ ] Do **not** create a second package only to rename the technical namespace.

## 3. Configure Play App Signing + closed testing

- [ ] **Test and release → Testing → Closed testing → Create track** (for example `beta`).
- [ ] **Testers** → add the approved Google Group or email list → save.
- [ ] Confirm **Play App Signing** is enabled.
- [ ] Record both certificates shown under **App integrity**:
  - App signing key certificate.
  - Upload key certificate.

## 4. Maps SHA-1 — required for real Play installs

Play re-signs distributed builds with the **App signing key**, so the certificate on a tester device is not the upload/debug certificate.

- [ ] Play Console → NEXUS → **Test and release → Setup → App integrity → App signing** → copy the **App signing SHA-1**.
- [ ] Also copy the **Upload key SHA-1** for sideload/release-build diagnostics.
- [ ] Google Cloud Console → **APIs & Services → Credentials** → `GOOGLE_MAPS_API_KEY_RELEASE`:
  - Application restrictions = **Android apps**.
  - API restrictions = **Maps SDK for Android**.
  - Add package `com.g88` + **App signing SHA-1**.
  - Add package `com.g88` + **Upload key SHA-1** when sideloaded release builds also need Maps.
- [ ] Keep the debug key separate.

A grey/blank map on Play-installed builds is a release blocker until this restriction is correct.

## 5. Build and upload the next approved AAB

- [ ] Recheck the highest uploaded Play `versionCode` across all tracks (13 was the last documented maximum on December 4); select a strictly higher value.
- [ ] Verify `android-release-signing` environment protections, intended upload certificate and required signing credentials. Signing enablement requires separate owner authorization.
- [ ] Once authorized, GitHub Actions → **Android Release (AAB)** → manual dispatch on `master`, `sign_release=true`, `NEXUS_ANDROID_SIGNING_ENABLED=true`, approved higher `version_code`, `publish=false`. Tag pushes cannot trigger this workflow.
- [ ] Download the `g88-release-aab` artifact. The artifact name is a technical compatibility name; the public app remains NEXUS.
- [ ] Play Console → **Closed testing → track → Create new release**.
- [ ] Upload the `.aab`.
- [ ] Paste release notes from `docs/play-release-notes.md`.
- [ ] Review the resolved package/version/signing details before rollout.
- [ ] Roll out only to the intended closed-testing track after separate approval and candidate acceptance.

## 6. Store listing + policy declarations

- [ ] **Main store listing** uses **NEXUS** everywhere: app name, descriptions, icon, feature graphic and screenshots.
- [ ] Screenshots show the current Android v3 Map / Experiences / Opportunities / Connections / Identity controls (see `docs/IA_NAVIGATION.md`) and final NEXUS entity grammar. Older RC3 navigation is not current.
- [ ] **Privacy policy** points to `https://g88-legal.onrender.com/privacy`; public page content must be NEXUS-branded even though the infrastructure hostname is legacy.
- [ ] Complete **Data Safety** from the release build and actual architecture, not from branding assumptions. Confirm at minimum the real handling of:
  - location;
  - account/profile information;
  - photos/video and verification uploads where enabled;
  - messages/interactions;
  - diagnostics/analytics;
  - deletion behavior;
  - data transmitted by every third-party library/SDK and any service provider; reconcile SDK declarations with the final signed AAB and production configuration.
- [ ] Confirm data-in-transit encryption declarations against production configuration.
- [ ] Confirm account deletion is described consistently with the in-app delete flow and a **public external deletion-request URL** is deployed/verified (`docs/legal/delete-account/index.html` is draft source only).
- [ ] Complete content rating, target audience, app access and any other Play declarations truthfully.
- [ ] Select **18 and over only** for the first NEXUS release, matching the owner-approved product scope (Social 18+, Dating OFF). A self-entered DOB is an age declaration, not independent proof of age.
- [ ] Review whether the core nearby-people discovery + spontaneous chat flow is considered by Google Play to facilitate randomly connecting users who do not know one another. If in scope, use the Play Console functionality/tools to block minors; do not rely on a hidden client screen alone. Given the chosen 18+ scope, treat Restrict Minor Access as a required owner-side Console check until policy classification is documented.
- [ ] Apply the Google Play policy update announced 15 July 2026 and effective 26 August 2026: the age-restricted functionality policy explicitly includes apps whose core functionality is to randomly connect users to spontaneously communicate with people they do not know. Document NEXUS's real discovery/Waves/chat flow against this definition; Dating OFF does not by itself resolve the random-chat classification.
- [ ] The same 26 August 2026 expansion brings anonymous/random chat apps into the Child Safety Standards policy scope. Keep the standards/reporting/contact gate open even if the final Play classification is Social and no children are intended to use the app.
- [ ] Confirm the app's Play category. If declared as **Social**, Child Safety Standards apply even when the target audience is adults only; excluding children from the audience does not remove this obligation.
- [ ] **Precise location permission declaration (new November 2026 Play Console workflow):**
  - The Android manifest requests `ACCESS_FINE_LOCATION` **and** `ACCESS_COARSE_LOCATION`; do not characterize NEXUS as coarse-only.
  - For the user-facing purpose, distinguish **Search nearby** (public map discovery) from **Live tracking** (user-initiated, continuously updated precise location in 1:1 chat).
  - Explain why one-time location selection or coarse permission is insufficient *for opted-in live tracking*, while retaining coarse-location functionality where technically feasible.
  - Confirm there is no `ACCESS_BACKGROUND_LOCATION` in the release manifest and no undisclosed background tracking.
  - Complete the Play Console precise-location justification when offered. Google's November 2026 declaration precedes **27 January 2027** enforcement; do not wait for the mandatory deadline.
  - Re-check the final merged/signed AAB manifest and runtime permissions; source manifest alone is insufficient.
- [ ] **Data Safety precision:** NEXUS's public ~120m H3 cell is still below Google's **3 km²** threshold for *precise* location. Mark precise-location collection based on off-device processing and optional live DM persistence, not solely on how coarsened pins look.
- [ ] **UGC Terms acceptance:** #1188 merged version/hash-bound explicit acceptance and server-side write checks. Deployed runtime configuration and signed-device enforcement are not certified. The limited-use option must preserve report, block and account deletion while the API rejects content creation/upload/message sending. Keep enforcement disabled until the approved Terms hash, Privacy/Data Safety update, migration and staging/device QA are complete.

### 6A. 18+ enforcement and Child Safety Standards

- [ ] Verify the exact signed release AAB and deployed API enforce adult eligibility for email registration, Google OAuth, existing/legacy accounts, refresh/session restore, protected REST routes and Socket.IO. Keep production `NEXUS_REQUIRE_ADULT_AGE` OFF until separately isolated staging and physical-device cases pass.
- [ ] Test an under-18 synthetic account, DOB-null legacy account, OAuth DOB-null account, account switch, network/database failure, deep link, push, and active Socket.IO session. No protected Social access is allowed until the server confirms eligibility.
- [ ] Keep Dating disabled end-to-end for RC1: mobile UI, profile preference writes, REST likes/pass, Dating discovery and Dating realtime events. Track #1173; do not turn on either Dating approval setting for RC1.
- [ ] For a Social-category app, prepare publicly accessible CSAE/CSAM standards regardless of target age. The current repository page is source text only; confirm the exact version is legally reviewed, published at an anonymous HTTPS URL, and names NEXUS before entering it in Play Console.
- [ ] Verify the complete in-app report/feedback and block mechanisms on the exact signed AAB and deployed API; run synthetic report → admin queue → authorized moderation action → audit trail tests. The Terms gate must leave these safety/account routes usable without consent. Do not claim CSAM operational handling solely from source files.
- [ ] Confirm the named Child Safety point of contact, exact Play developer-account mailbox, monitored access and successful test delivery. Do not publish an address until the owner confirms it and delivery is verified.
- [ ] Record operational coverage, backup responder, lawful escalation route and evidence-retention/deletion process with counsel. Do not promise a 24/7 or fixed response SLA without staffed capacity.
- [ ] Record the product owner's exact policy approvals and any qualified legal review or explicit waiver separately for Terms, Privacy and Child Safety. The recorded Terms v1.0 waiver does not establish approval of other policies or future revisions.
- [ ] **Publication warning:** Render `g88-legal` serves `docs/legal`; auto-deploy was reported OFF in #1235. Recheck the live setting before any publication. Do not treat merging a legal candidate as publication authorization; use a separate reviewed publication operation.
- [ ] Verify anonymous HTTPS 200 + final page content, version/date, NEXUS branding, policy links and mobile layout after approved publication.

Policy references:
- Age-restricted functionality: https://support.google.com/googleplay/android-developer/answer/16302250
- Child Safety Standards: https://support.google.com/googleplay/android-developer/answer/14747720
- User-generated content: https://support.google.com/googleplay/android-developer/answer/9876937
- Data Safety: https://support.google.com/googleplay/android-developer/answer/10787469


## 7. NEXUS legal gate — production only

Closed testing may proceed while Terms are under review, but production must remain **NO-GO** until all items below pass:

- [ ] #592 is resolved with the approved Terms content and actual runtime enforcement for the NEXUS feature set; external counsel review of v1.0 was waived, not performed.
- [ ] Dedicated public Terms URL is live (preferred compatibility path: `https://g88-legal.onrender.com/terms`).
- [ ] Terms page title/header/footer visibly use **NEXUS**.
- [ ] `TERMS_OF_SERVICE_URL` resolves to `/terms`, not `/privacy`.
- [ ] Auth, Settings, Help and About open the dedicated Terms page.
- [ ] Privacy and Terms are separate documents.
- [ ] A non-authenticated browser can load both public URLs.

Do not ship production with a control labeled **Terms of Service** that opens Privacy Policy content.

## 8. Ship to closed testers

- [x] Publish a closed testing release (owner screenshot, 2026-12-10).
- [x] Reach the minimum 12 opted-in testers (same screenshot; exact count not shown).
- [ ] Verify at least 12 testers remain continuously opted in for 14 days; record actual qualifying start/completion in Console. See [Google Play testing requirements](https://support.google.com/googleplay/android-developer/answer/14151465).
- [ ] Collect genuine tester feedback, document fixes, and obtain Google's production-access approval. Apply for production was disabled on 2026-12-10.
- [ ] Copy the closed-testing opt-in URL from the configured track.
- [ ] Install from Play on a real Android device.
- [ ] Confirm Maps renders with the Play app-signing certificate.
- [ ] Run the exact release candidate through applicable historical #580 tests and record new device evidence.
- [ ] Smoke-test sign-in, map discovery, entity sheets, Connections, Marketplace and account settings.
- [ ] Record device/Android version and the exact release versionCode used for sign-off.

## 9. Physical-device NEXUS sign-off

The exact candidate must verify:

- native dark launch → NEXUS launch animation → spatial handoff with no white flash or stale artwork;
- logged-out and incomplete-profile launch paths do **not** show the map halo;
- Reduced Motion behavior;
- final entity identity: person=circle, event=four-point star, listing=square, opportunity/other=diamond;
- Map / Experiences / Opportunities / Connections / Identity navigation, with Experiences and Opportunities as spatial lenses on the existing Map;
- light / dark / system / PROTOS NEXUS theme behavior;
- no visible legacy `G88` product branding;
- no public numeric trust/popularity score or trust-booster language;
- privacy-safe map presence and no exact-coordinate exposure;
- TalkBack, larger text and 44dp interaction targets.

## 10. Optional automation after the first manual release

If Play/API publishing is enabled later:

- [ ] Create a dedicated Play publishing service account with minimum required access.
- [ ] Grant only the target app/release permissions needed for the chosen workflow.
- [ ] Store the service-account credential in the configured GitHub secret.
- [ ] Validate automation first against a testing track; do not grant broader production rights than needed.

---

## Production go / no-go

Production is **GO** only when all of the following are true:

- [ ] Google Play production access is approved after completing the applicable closed-test prerequisites; separate owner release approval is recorded.
- [ ] exact release candidate passes applicable historical #580 tests on a physical Android device with fresh evidence;
- [ ] #592 dedicated Terms requirement is resolved, with affirmative current-version acceptance enforced before UGC creation/upload;
- [ ] 18+ enforcement passes isolated staging and physical-device tests; Play Console minor restriction is configured where required;
- [ ] Child Safety Standards are legally approved, publicly published and operationally tested (including reporting/contact);
- [ ] Privacy/Terms/Data Safety/store copy match actual production behavior;
- [ ] Play App Signing + Maps restrictions are verified on a Play-installed build;
- [ ] no P0/P1 product, privacy, trust, abuse-prevention or release regressions remain.

Technical identifiers such as `com.g88`, `@g88/*`, storage keys, signing certificate OU and the `g88-legal` hostname are compatibility/infrastructure identifiers. They must not be mechanically renamed as part of the NEXUS visual/release migration.
