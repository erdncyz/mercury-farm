#!/bin/bash
# Builds mercury-forward.jar from Forward.java. Needs a JDK (the one in Android Studio will do) and the
# Android SDK with a platform and build-tools.
set -euo pipefail
cd "$(dirname "$0")"

STUDIO_JDK="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
if [ -z "${JAVA_HOME:-}" ] && [ -d "$STUDIO_JDK" ]; then
    export JAVA_HOME="$STUDIO_JDK"
fi
JAVAC="${JAVA_HOME:+$JAVA_HOME/bin/}javac"
SDK="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
PLATFORM="$(ls -d "$SDK"/platforms/android-* | sort -V | tail -1)/android.jar"
D8="$(ls -d "$SDK"/build-tools/* | sort -V | tail -1)/d8"

CLASSES="$(mktemp -d)"
trap 'rm -r "$CLASSES"' EXIT
"$JAVAC" -Xlint:-options --release 8 -cp "$PLATFORM" -d "$CLASSES" Forward.java
"$D8" --release --min-api 16 --lib "$PLATFORM" --output mercury-forward.jar "$CLASSES"/io/mercury/*.class
ls -l mercury-forward.jar
