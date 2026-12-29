#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

MODE="${1:-debug}"

# Auto-detect JDK 17+ if JAVA_HOME is unset or points to an invalid directory
if [[ -z "${JAVA_HOME:-}" || ! -x "${JAVA_HOME}/bin/java" ]]; then
  unset JAVA_HOME
  for candidate in \
    "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home" \
    "/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home" \
    "/usr/local/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home" \
    "/Applications/Android Studio.app/Contents/jbr/Contents/Home"
  do
    if [[ -x "$candidate/bin/java" ]]; then
      export JAVA_HOME="$candidate"
      break
    fi
  done
fi

if [[ -n "${JAVA_HOME:-}" ]]; then
  export PATH="$JAVA_HOME/bin:$PATH"
fi

# Auto-detect Android SDK if ANDROID_HOME is not set
if [[ -z "${ANDROID_HOME:-}" ]]; then
  if [[ -d "$HOME/Library/Android/sdk" ]]; then
    export ANDROID_HOME="$HOME/Library/Android/sdk"
  elif [[ -d "$HOME/Android/Sdk" ]]; then
    export ANDROID_HOME="$HOME/Android/Sdk"
  fi
fi

if [[ -z "${ANDROID_HOME:-}" ]]; then
  echo "Error: ANDROID_HOME not found. Set ANDROID_HOME or install Android SDK." >&2
  exit 1
fi

if [[ ! -f local.properties ]]; then
  echo "sdk.dir=$ANDROID_HOME" > local.properties
fi

echo "Using JAVA_HOME=${JAVA_HOME:-$(which java)}"
echo "Using ANDROID_HOME=$ANDROID_HOME"

NAS_SHARE_MOUNT="/Volumes/Media"
NAS_APK_DIR="${NAS_APK_DIR:-$NAS_SHARE_MOUNT/Utils/zNews}"

copy_apk_to_nas() {
  local src_apk="$1"
  local dest_name="${2:-$(basename "$src_apk")}"

  if [[ "${SKIP_NAS_COPY:-0}" == "1" ]]; then
    echo "Notice: SKIP_NAS_COPY=1 set. Skipping NAS copy."
    return 0
  fi

  if [[ ! -d "$NAS_SHARE_MOUNT" ]]; then
    echo "Error: Required NAS volume not mounted at $NAS_SHARE_MOUNT (smb://iptimenas/Media)." >&2
    echo "Mount smb://iptimenas/Media and re-run, or pass SKIP_NAS_COPY=1 only for offline testing." >&2
    return 1
  fi

  mkdir -p "$NAS_APK_DIR"
  local dest_path="$NAS_APK_DIR/$dest_name"
  local tmp_path="$NAS_APK_DIR/.${dest_name}.tmp.$$"
  if cp -X "$src_apk" "$tmp_path" && mv -f "$tmp_path" "$dest_path" && cmp -s "$src_apk" "$dest_path"; then
    echo "Copied & verified APK on NAS: $dest_path (smb://iptimenas/Media/Utils/zNews/$dest_name)"
    ls -lh "$dest_path"
  else
    rm -f "$tmp_path" 2>/dev/null || true
    echo "Error: Failed to copy or verify APK at $dest_path" >&2
    return 1
  fi
}

case "$MODE" in
  debug)
    ./gradlew testDebugUnitTest assembleDebug
    APK_PATH="$SCRIPT_DIR/app/build/outputs/apk/debug/app-debug.apk"
    echo ""
    echo "Built Debug APK: $APK_PATH"
    ls -lh "$APK_PATH"
    copy_apk_to_nas "$APK_PATH" "app-debug.apk"
    ;;
  release)
    ./gradlew testDebugUnitTest assembleRelease
    APK_DIR="$SCRIPT_DIR/app/build/outputs/apk/release"
    echo ""
    echo "Built Release APK artifacts in: $APK_DIR"
    ls -lh "$APK_DIR"/*.apk
    for apk in "$APK_DIR"/*.apk; do
      [[ -f "$apk" ]] && copy_apk_to_nas "$apk"
    done
    ;;
  *)
    echo "Usage: ./build-apk.sh [debug|release]" >&2
    exit 1
    ;;
esac
