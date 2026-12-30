#!/usr/bin/env bash
# Writes the Dokploy template and winget manifests for a published release: ./generate.sh 2.1.0
set -euo pipefail
V="${1:?version, for example 2.1.0}"; cd "$(dirname "$0")"; ROOT="$(git rev-parse --show-toplevel)"
read -r SHA DATE < <(gh release view "v$V" -R dbo-studio/dbo --json assets,publishedAt \
  -q '(.assets[]|select(.name|endswith("x64-setup.exe"))|.digest|ltrimstr("sha256:")|ascii_upcase)+" "+.publishedAt[:10]')
[ ${#SHA} -eq 64 ] || { echo "no installer digest for v$V" >&2; exit 1; }

D=dokploy/blueprints/dbo-studio; rm -rf dokploy winget; mkdir -p "$D"; cp "$ROOT/docs/img/logo.svg" "$D/dbo-studio.svg"
cat > "$D/docker-compose.yml" <<EOF
services:
  dbo-studio:
    image: ghcr.io/dbo-studio/dbo/dbo:$V
    restart: unless-stopped
    environment:
      - APP_PORT=8080
      - APP_AUTH_MODE=local
      - APP_ADMIN_EMAIL=\${APP_ADMIN_EMAIL}
      - APP_ADMIN_PASSWORD=\${APP_ADMIN_PASSWORD}
      - APP_PUBLIC_URL=\${APP_PUBLIC_URL}
      - APP_ALLOWED_ORIGINS=\${APP_PUBLIC_URL}
    volumes:
      - dbo_data:/backend/data
    expose:
      - "8080"

volumes:
  dbo_data:
EOF
cat > "$D/template.toml" <<'EOF'
[variables]
main_domain = "${domain}"
admin_email = "${email}"
admin_password = "${password:32}"

[config]
mounts = []

[[config.domains]]
serviceName = "dbo-studio"
port = 8080
host = "${main_domain}"

[config.env]
APP_ADMIN_EMAIL = "${admin_email}"
APP_ADMIN_PASSWORD = "${admin_password}"
APP_PUBLIC_URL = "http://${main_domain}"
EOF
cat > "$D/meta.json" <<EOF
{
  "id": "dbo-studio",
  "name": "DBO Studio",
  "version": "$V",
  "description": "DBO Studio is an open-source web GUI for PostgreSQL, MySQL, SQLite, MongoDB and Redis, with a SQL editor, table designer and scheduled backups.",
  "logo": "dbo-studio.svg",
  "links": {
    "github": "https://github.com/dbo-studio/dbo",
    "website": "https://dbo-studio.com",
    "docs": "https://dbo-studio.com/docs"
  },
  "tags": ["database", "sql", "management"]
}
EOF

ID=DBOStudio.DBOStudio; W="winget/manifests/d/DBOStudio/DBOStudio/$V"; mkdir -p "$W"
cat > "$W/$ID.yaml" <<EOF
# yaml-language-server: \$schema=https://aka.ms/winget-manifest.version.1.9.0.schema.json
PackageIdentifier: $ID
PackageVersion: $V
DefaultLocale: en-US
ManifestType: version
ManifestVersion: 1.9.0
EOF
cat > "$W/$ID.installer.yaml" <<EOF
# yaml-language-server: \$schema=https://aka.ms/winget-manifest.installer.1.9.0.schema.json
PackageIdentifier: $ID
PackageVersion: $V
InstallerType: nullsoft
Scope: user
UpgradeBehavior: install
ReleaseDate: $DATE
Installers:
- Architecture: x64
  InstallerUrl: https://github.com/dbo-studio/dbo/releases/download/v$V/DBO_${V}_x64-setup.exe
  InstallerSha256: $SHA
ManifestType: installer
ManifestVersion: 1.9.0
EOF
cat > "$W/$ID.locale.en-US.yaml" <<EOF
# yaml-language-server: \$schema=https://aka.ms/winget-manifest.defaultLocale.1.9.0.schema.json
PackageIdentifier: $ID
PackageVersion: $V
PackageLocale: en-US
Publisher: DBO Studio
PublisherUrl: https://dbo-studio.com
PublisherSupportUrl: https://github.com/dbo-studio/dbo/issues
PackageName: DBO Studio
PackageUrl: https://github.com/dbo-studio/dbo
License: MIT
LicenseUrl: https://github.com/dbo-studio/dbo/blob/master/LICENSE
ShortDescription: Open-source database GUI for PostgreSQL, MySQL, SQLite, MongoDB and Redis.
Tags:
- database
- mongodb
- mysql
- postgresql
- redis
- sql
- sqlite
ReleaseNotesUrl: https://github.com/dbo-studio/dbo/releases/tag/v$V
ManifestType: defaultLocale
ManifestVersion: 1.9.0
EOF
echo "generated for $V"
