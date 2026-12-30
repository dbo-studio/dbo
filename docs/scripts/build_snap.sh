#!/bin/sh
# Pack the Tauri .deb into a Snap. Usage:
#   sh ./docs/scripts/build_snap.sh [path/to/DBO_<version>_amd64.deb]
set -eu

ROOT=$(CDPATH= cd -- "$(dirname "$0")/../.." && pwd)
cd "$ROOT"

VERSION=$(tr -d '[:space:]' < docs/scripts/VERSION)
DEB=${1:-"desktop/target/release/bundle/deb/DBO_${VERSION}_amd64.deb"}

if [ ! -f "$DEB" ]; then
  echo "Debian package not found: $DEB" >&2
  exit 1
fi

if ! command -v snapcraft >/dev/null 2>&1; then
  echo "snapcraft is required (sudo snap install snapcraft --classic)" >&2
  exit 1
fi

mkdir -p .cache/linux-packages
cp "$DEB" .cache/linux-packages/dbo.deb

# snapcraft only reads its config from the project root, so put a copy there for the build.
trap 'rm -f snap/snapcraft.yaml; rmdir snap 2>/dev/null || true' EXIT
mkdir -p snap
cp docs/distribution/snapcraft.yaml snap/snapcraft.yaml

# Destructive mode must run as root so snapcraft can install the GNOME SDK snaps.
if [ "$(id -u)" -eq 0 ]; then
  snapcraft pack --destructive-mode
else
  sudo snapcraft pack --destructive-mode
fi

SNAP=$(ls -1 ./*.snap 2>/dev/null | head -n 1 || true)
if [ -z "$SNAP" ]; then
  echo "snapcraft did not produce a .snap file" >&2
  exit 1
fi

echo "Built $SNAP"
