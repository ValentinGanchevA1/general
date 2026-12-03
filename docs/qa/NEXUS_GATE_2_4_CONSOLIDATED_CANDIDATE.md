# Gate 2.4 consolidated staging candidate — DO NOT MERGE

Validation-only snapshot based on master `c7e0d161f83b931ab573d4eb9832081cc180f447`. No live services, secrets, migrations or deployment authorized.

- Security #1230: `6a34d89b35bbf40f7b535958bae8d7acb232e13d` (70 exact changed blobs).
- Redis #1222: `8d88df5011bcf3873bbe7e47dc8db55329f50e28` (14 exact changed blobs).
- Worlds #1199: `c53f691c67d5ef16d0bfd896f50a33a3d690d42d` (29 changed paths; only offline workflow branch selector adapted to this candidate).
- Original baseline migration directory unchanged: `65e5c5958663e810d10802088056f3d71b726194`.
## Gate 2.4B reconciliation

- #1221 supplies moderator and reviewer identity guards and reviewer socket reauthorization. Separate reviewer and verification database identities and verification-writer value constraints are open.
- #1223 supplies the disposable PostGIS 3.3.7 and 3.7.0 checks and the application function search-path rehearsal. These runs cover upstream PostGIS core.
- #1228 supplies group preservation and successor selection under lock. The candidate uses one transactional enqueue into `account_cleanup.jobs` with a separate restricted cleanup process. The parallel 0077 outbox implementation and subsequent deletion challenge changes remain outside the candidate.
- The regular Android Build artifact from run 47086849251 contains package `com.g88`, production API host `g88-api.onrender.com`, and signer SHA-256 `24f27aff192ee0a93b04f863f093a79adf776a0ea86ff6df097191ab75ec823b`. Treat it as production-targeting. The offline Worlds workflow builds `com.g88.qa` with the debug certificate and `worlds-qa-ci.invalid`.
- This is not a final release candidate. Keep draft; never merge this snapshot. No production flag changes, provider writes, role activation, connected APK, or publication. Fresh CI is required; offline APK uses placeholder configuration only. All live staging gates remain HOLD.
