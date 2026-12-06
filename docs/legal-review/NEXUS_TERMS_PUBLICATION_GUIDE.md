# NEXUS Terms release and publication

[#592](https://github.com/ValentinGanchevA1/general/issues/592) records the release
owner's waiver of external counsel sign-off. The release owner still approves
the final text and its exact bytes before production acceptance is enabled.
Google Play's [UGC policy](https://support.google.com/googleplay/android-developer/answer/9876937)
requires acceptance before users can create or upload UGC.

## Current evidence — 2026-12-04

[#592](https://github.com/ValentinGanchevA1/general/issues/592) records owner approval (external counsel sign-off waived, not performed) and hosted Terms v1.0, effective 2026-11-26, SHA-256 `4089d250557fff92282220bdf623558e4b023ac50fa455e7267b5cd04eb68bfc`, verified by [workflow 47150460263](https://github.com/ValentinGanchevA1/general/actions/runs/47150460263). [#1188](https://github.com/ValentinGanchevA1/general/pull/1188) is merged. Publication is not runtime acceptance: migration 0079, matching runtime configuration, signed Android acceptance and UGC enforcement still require verification. Keep mandatory enforcement off pending these gates; #592 remains open.

## Procedure for future revisions

1. Review the final HTML against deployed NEXUS behavior. Keep the NEXUS title,
   Terms heading, immutable version comment, effective date in a time element,
   canonical Privacy link and index,follow robots metadata.
2. Keep the final candidate and the approval record in this directory using
   NEXUS_TERMS_CANDIDATE.html and NEXUS_TERMS_APPROVAL.json. Use the actual
   approval date, even if it is later than the effective date shown on an
   already-published page. Record the owner's name, role and exact SHA-256.
3. Run node scripts/legal/prepare-approved-terms.mjs for a dry run. For initial
   publication, run it with --write and NEXUS_TERMS_PUBLICATION_AUTHORIZED=YES
   after approval. Changes to the existing public file go through a reviewed
   PR. The script refuses to overwrite an existing page.
4. After the reviewed update deploys to Render, verify anonymous HTTPS access,
   the separate Privacy page, the version and the SHA-256 of the response bytes.
   Use the approved version and hash in the Android production release guard
   and match them to the backend acceptance configuration.
5. Verify the staging migration and acceptance path in #1188. On the signed
   release candidate, test fresh email and Google sign-in, existing accounts,
   reacceptance after a version change, REST and Socket.IO write denial before
   acceptance, and continued access to reporting, blocking and account deletion.
6. Record the production and device evidence on #592 before closing it or
   authorizing production enforcement.
