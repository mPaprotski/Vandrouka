#!/bin/sh
# Run after installing the release APK on a test device. Preserves app data.
set -eu
: "${ANDROID_SERIAL:?Select a test device with ANDROID_SERIAL}"
package=by.vandrouka.app
adb shell am force-stop "$package"
adb shell am start -W -n "$package/.MainActivity"
pid=$(adb shell pidof "$package" | tr -d '\r')
sleep 12
current=$(adb shell pidof "$package" | tr -d '\r')
if [ -z "$pid" ] || [ "$current" != "$pid" ]; then
  echo "Android process exited or restarted during startup" >&2
  adb logcat -d -b crash -t 100 | grep -E 'JavascriptException|FATAL EXCEPTION|Process: by.vandrouka.app' >&2 || true
  exit 1
fi
echo "Android process $pid survived cold start"
