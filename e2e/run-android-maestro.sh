#!/usr/bin/env bash
set -euo pipefail

shopt -s nullglob
apks=(android/app/build/outputs/apk/release/*x86_64-release.apk)
if (( ${#apks[@]} != 1 )); then
  echo "Expected a single x86_64 release APK, found ${#apks[@]}." >&2
  exit 1
fi
adb install -r "${apks[0]}"

if [[ ${RUN_FORECAST_ALERTS:-false} = true ]]; then
  results=e2e/results/glucose-forecast
  mkdir -p "$results"
  if maestro test e2e/maestro/development/glucose-forecast-alert.yaml \
    --test-output-dir="$results" --format JUNIT --output "$results/report.xml"; then
    exit 0
  fi
  adb exec-out screencap -p > "$results/failure.png" || true
  if adb shell uiautomator dump /sdcard/forecast-smoke-ui.xml; then
    adb pull /sdcard/forecast-smoke-ui.xml "$results/"
  fi
  exit 1
fi

maestro test e2e/maestro/product-hub-smoke.yaml
mkdir -p e2e/results/calendar
maestro test e2e/maestro/day-graph-calendar.yaml --test-output-dir=e2e/results/calendar --format JUNIT --output e2e/results/calendar/report.xml
maestro test e2e/maestro --exclude-tags=product
