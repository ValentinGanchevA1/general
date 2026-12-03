#!/usr/bin/env bash
# Render g88-api: deterministic application BUILD ONLY, with no DB access.
# Do not use this script as approval for a production release or migrations.
set -euo pipefail

# Keep the bootstrap tool aligned with the repository packageManager declaration.
npm install -g --ignore-scripts pnpm@11.1.3
# pnpm uses the checked-in allowBuilds policy; native bcrypt needs its approved build.
pnpm install --frozen-lockfile --filter @g88/shared --filter @g88/backend
pnpm --filter @g88/shared run build
# Use the lockfile-installed Nest CLI via the package script, never npx.
pnpm --filter @g88/backend run build
