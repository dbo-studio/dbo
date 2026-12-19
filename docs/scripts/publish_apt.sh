#!/bin/sh
# Build a signed APT repository from one or more .deb files.
# Usage:
#   APT_GPG_PRIVATE_KEY="$(cat key.asc)" \
#     sh ./docs/scripts/publish_apt.sh --deb path/to.deb --out site
set -eu

DEB=""
OUT=""
PAGES_URL=${APT_PAGES_URL:-https://dbo-studio.com/releases/apt}
SUITE=stable
COMPONENT=main
ARCH=amd64

while [ $# -gt 0 ]; do
  case "$1" in
    --deb)
      DEB=$2
      shift 2
      ;;
    --out)
      OUT=$2
      shift 2
      ;;
    --pages-url)
      PAGES_URL=$2
      shift 2
      ;;
    *)
      echo "unknown argument: $1" >&2
      exit 1
      ;;
  esac
done

if [ -z "$DEB" ] || [ -z "$OUT" ]; then
  echo "usage: publish_apt.sh --deb <file.deb> --out <dir>" >&2
  exit 1
fi

if [ ! -f "$DEB" ]; then
  echo "Debian package not found: $DEB" >&2
  exit 1
fi

if [ -z "${APT_GPG_PRIVATE_KEY:-}" ]; then
  echo "APT_GPG_PRIVATE_KEY is required" >&2
  exit 1
fi

if ! command -v apt-ftparchive >/dev/null 2>&1; then
  echo "apt-ftparchive is required (apt-utils)" >&2
  exit 1
fi

GNUPGHOME=$(mktemp -d)
export GNUPGHOME
trap 'rm -rf "$GNUPGHOME"' EXIT

import_key() {
  key=$1
  case "$key" in
    *'\\n'*)
      printf '%b\n' "$key"
      ;;
    *)
      printf '%s\n' "$key"
      ;;
  esac
}

if [ -n "${APT_GPG_PASSPHRASE:-}" ]; then
  import_key "$APT_GPG_PRIVATE_KEY" | gpg --batch --yes --pinentry-mode loopback \
    --passphrase "$APT_GPG_PASSPHRASE" --import
else
  import_key "$APT_GPG_PRIVATE_KEY" | gpg --batch --yes --import
fi

FPR=$(gpg --batch --list-secret-keys --with-colons | awk -F: '/^fpr:/{print $10; exit}')
if [ -z "$FPR" ]; then
  echo "failed to import APT_GPG_PRIVATE_KEY" >&2
  exit 1
fi

gpg_sign() {
  if [ -n "${APT_GPG_PASSPHRASE:-}" ]; then
    gpg --batch --yes --pinentry-mode loopback --passphrase "$APT_GPG_PASSPHRASE" \
      --local-user "$FPR" "$@"
  else
    gpg --batch --yes --local-user "$FPR" "$@"
  fi
}

rm -rf "$OUT"
mkdir -p "$OUT/pool/$COMPONENT/d/dbo" "$OUT/dists/$SUITE/$COMPONENT/binary-$ARCH"

# Keep previously published packages so apt upgrade still sees older versions.
if curl -fsI "$PAGES_URL/dists/$SUITE/Release" >/dev/null 2>&1; then
  tmp=$(mktemp -d)
  if curl -fsSL "$PAGES_URL/dists/$SUITE/$COMPONENT/binary-$ARCH/Packages" -o "$tmp/Packages"; then
    awk '/^Filename: / { print $2 }' "$tmp/Packages" | while read -r rel; do
      [ -n "$rel" ] || continue
      dest="$OUT/$rel"
      mkdir -p "$(dirname "$dest")"
      curl -fsSL "$PAGES_URL/$rel" -o "$dest"
    done
  fi
  rm -rf "$tmp"
fi

DEB_NAME=$(basename "$DEB")
cp "$DEB" "$OUT/pool/$COMPONENT/d/dbo/$DEB_NAME"

(
  cd "$OUT"
  apt-ftparchive packages "pool/$COMPONENT" > "dists/$SUITE/$COMPONENT/binary-$ARCH/Packages"
  gzip -9kf "dists/$SUITE/$COMPONENT/binary-$ARCH/Packages"

  apt-ftparchive \
    -o APT::FTPArchive::Release::Origin="DBO Studio" \
    -o APT::FTPArchive::Release::Label="DBO Studio" \
    -o APT::FTPArchive::Release::Suite="$SUITE" \
    -o APT::FTPArchive::Release::Codename="$SUITE" \
    -o APT::FTPArchive::Release::Components="$COMPONENT" \
    -o APT::FTPArchive::Release::Architectures="$ARCH" \
    release "dists/$SUITE" > "dists/$SUITE/Release"

  gpg_sign --clearsign -o "dists/$SUITE/InRelease" "dists/$SUITE/Release"
  gpg_sign -abs -o "dists/$SUITE/Release.gpg" "dists/$SUITE/Release"
  gpg --batch --verify "dists/$SUITE/InRelease" >/dev/null

  gpg --batch --armor --export "$FPR" > dbo-archive-keyring.asc
  gpg --batch --export "$FPR" > dbo-archive-keyring.gpg
  : > .nojekyll

  cat > index.html <<EOF
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>DBO Studio APT repository</title>
</head>
<body>
  <h1>DBO Studio APT repository</h1>
  <pre>
curl -fsSL ${PAGES_URL}/dbo-archive-keyring.gpg | sudo tee /usr/share/keyrings/dbo-archive-keyring.gpg >/dev/null
echo "deb [signed-by=/usr/share/keyrings/dbo-archive-keyring.gpg] ${PAGES_URL} ${SUITE} ${COMPONENT}" | sudo tee /etc/apt/sources.list.d/dbo.list
sudo apt update
sudo apt install dbo
  </pre>
</body>
</html>
EOF
)

grep -q '^Package: dbo$' "$OUT/dists/$SUITE/$COMPONENT/binary-$ARCH/Packages"
test -s "$OUT/dists/$SUITE/InRelease"
test -s "$OUT/dbo-archive-keyring.gpg"

echo "APT repository written to $OUT"
