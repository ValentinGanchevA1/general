#!/usr/bin/env bash
# CoreSimulator processes run on the macOS host. Read one complete process
# snapshot so a failed inspection is distinguishable from an absent app.
simulator_app_state() {
  local pid="$1" processes
  if ! processes="$(ps -A -o pid=,comm=)" || [[ -z "$processes" ]]; then
    return 2
  fi
  awk -v pid="$pid" '
    $1 == pid && /\/G88[.]app\/G88[[:space:]]*$/ { found = 1 }
    END { exit !found }
  ' <<< "$processes"
}

report_launch_failure() {
  printf '::error title=iOS release simulator::%s\n' "$1"
  python3 - "$LAUNCH_STARTED_AT" <<'PY'
import json
import re
import sys
from pathlib import Path

reports = Path.home() / "Library" / "Logs" / "DiagnosticReports"
started = int(sys.argv[1])
for path in sorted(reports.glob("G88-*.ips"), reverse=True)[:5]:
    try:
        if path.stat().st_mtime < started:
            continue
        with path.open(encoding="utf-8") as report:
            report.readline()
            details = json.load(report)
    except (OSError, ValueError):
        continue
    summary = []
    for key, fields in (("exception", ("type", "signal")), ("termination", ("namespace", "code"))):
        section = details.get(key) if isinstance(details, dict) else None
        if not isinstance(section, dict):
            continue
        for field in fields:
            value = str(section.get(field, ""))
            if re.fullmatch(r"[A-Za-z0-9_.-]{1,40}", value):
                summary.append(f"{key}.{field}={value}")
    if summary:
        print("::notice title=iOS crash metadata::" + ", ".join(summary))
        break
PY
  if xcrun simctl spawn "$SIM_UDID" log show --last 2m --style compact \
    --predicate 'process == "G88"' 2>/dev/null |
    grep -F 'RNGoogleSignin: failed to determine clientID' >/dev/null; then
    echo "::notice title=iOS authentication::Native Google Sign-In reported a missing client ID."
  fi
}
