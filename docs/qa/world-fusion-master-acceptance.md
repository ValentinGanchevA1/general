# World Fusion — clean master replacement (FUSION-01–03)

Replaces the stale stacked #1057/#1058/#1059 path based on closed #1037. Base: 8f0fb353dfd137fad5eb1076fbea72cd775b0d0b. Uses #1147 first-run and shared WorldId plus W2-7 aggregate spatial suggestions. Pathfinder/Nocturne -> Experiences; Bazaar -> Opportunities. Architect remains a Map context, not a lens shortcut. No change to production flags, backend or external systems.

## MW-P0.1 — hydration hardening

- A failed AsyncStorage read is not an empty saved preference. Apply, Remove and lens shortcuts remain unavailable until hydration succeeds.
- Retry is explicit on the mounted screen and rechecks the live account; repeated in-flight reads are deduplicated.
- Regression tests cover read failure, write denial, retry recovery and a late rejected retry after account switch. Fresh exact-head CI and device acceptance are required.

## Acceptance
- [ ] Preview has no writes or map effects; Apply and Remove explicitly persist only World B under the account key.
- [ ] Account switching/logout clears Redux and map intent; late saves/hydration cannot update another account.
- [ ] First-run flow has no Fusion entry; Settings selector has the entry only when Worlds enabled. Production has no registered Fusion route.
- [ ] Saved Fusion requires second explicit tap; current account, persisted selection, manual filter summary, current lens and navigation readiness rechecked. Unknown or custom filters block shortcut.
- [ ] Verify manual layers, search, friends/dating, sort, marketplace taxonomy and place overlays; same map instance and camera.
- [ ] Test persistence failure, large font, TalkBack/VoiceOver, Reduce Motion and separate QA accounts. Use #1163 isolated QA build only after staging attestation.
- [ ] Fresh full CI / lint / typecheck / Jest / security; iOS launch smoke and device QA. No production rollout.
