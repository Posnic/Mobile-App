#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../modules/posnic-recognition"

device="$(xcrun simctl list devices available --json | python3 -c '
import json, sys
devices = json.load(sys.stdin)["devices"]
for runtime, entries in reversed(list(devices.items())):
    if ".iOS-" in runtime:
        for device in entries:
            if device["name"].startswith("iPhone") and device["isAvailable"]:
                print(device["udid"])
                sys.exit(0)
sys.exit("Install an iPhone simulator runtime in Xcode to test local PDF reading.")
')"
xcodebuild test -scheme PosnicPdfReader -destination "platform=iOS Simulator,id=$device" \
  -parallel-testing-enabled NO
