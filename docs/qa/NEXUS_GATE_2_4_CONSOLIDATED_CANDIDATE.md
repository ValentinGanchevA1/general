# Gate 2.4 consolidated staging candidate — DO NOT MERGE

Validation-only snapshot based on master `c7e0d161f83b931ab573d4eb9832081cc180f447`. No live services, secrets, migrations or deployment authorized.

- Security #1230: `6a34d89b35bbf40f7b535958bae8d7acb232e13d` (70 exact changed blobs).
- Redis #1222: `8d88df5011bcf3873bbe7e47dc8db55329f50e28` (14 exact changed blobs).
- Worlds #1199: `c53f691c67d5ef16d0bfd896f50a33a3d690d42d` (29 changed paths; only offline workflow branch selector adapted to this candidate).
- Original baseline migration directory unchanged: `65e5c5958663e810d10802088056f3d71b726194`.
- Excluded #1221/#1223/#1228: overlapping implementations require manual semantic integration, especially scoped reviewer authorization, provider parity, group-preserving deletion and migration 0077. No replacement or acceptance claim.
- This is not a final release candidate. Keep draft; never merge this snapshot. No production flag changes, provider writes, role activation, connected APK, or publication. Fresh CI is required; offline APK uses placeholder configuration only. All live staging gates remain HOLD.
