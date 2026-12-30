# Linux packages

DBO Studio can be installed on Debian/Ubuntu with APT or Snap. Both packages wrap the same Tauri `.deb` (`Package: dbo`, binaries `/usr/bin/DBO` and `/usr/bin/dbo-bin`).

Release CI builds the Linux desktop bundle in [`.github/workflows/build.yml`](../../.github/workflows/build.yml), then [`.github/workflows/linux-packages.yml`](../../.github/workflows/linux-packages.yml) packs the Snap, uploads it to the GitHub release, and publishes APT/Snap when the matching secrets exist.

## Install

### APT

```bash
curl -fsSL https://dbo-studio.com/releases/apt/dbo-archive-keyring.gpg | sudo tee /usr/share/keyrings/dbo-archive-keyring.gpg >/dev/null
echo "deb [signed-by=/usr/share/keyrings/dbo-archive-keyring.gpg] https://dbo-studio.com/releases/apt stable main" | sudo tee /etc/apt/sources.list.d/dbo.list
sudo apt update
sudo apt install dbo
```

The package installs the `DBO` desktop app. Launch it from the app menu or run `DBO`.

### Snap

```bash
sudo snap install dbo-studio
```

The Snap Store name is `dbo-studio`. After install, run `dbo-studio`.

Strict confinement cannot read hidden home paths by default. App data lives under `$SNAP_USER_COMMON`. Connect extra interfaces when you need them:

```bash
sudo snap connect dbo-studio:ssh-keys
sudo snap connect dbo-studio:removable-media
```

`ssh-keys` is for SSH tunnels. `removable-media` is for SQLite files outside the home directory.

## One-time publish setup

These steps are required once. After that, running **DBO App Publish** builds and publishes the Linux packages with the desktop release.

### Website (APT)

The signed repo is uploaded over SSH to `public/releases/apt` on the website server (`https://dbo-studio.com/releases/apt`).

1. Create a signing key that will not expire soon:

```bash
gpg --batch --passphrase '' --quick-gen-key "DBO Studio APT <dbo@dbo-studio.com>" rsa4096 sign 0
gpg --armor --export-secret-keys "DBO Studio APT" > dbo-apt-private.asc
```

2. Add repository secrets:
   - `SSH_HOST`, `SSH_USER`, `SSH_PASSWORD`, `DEPLOY_PATH` — website server and project path
   - `WEBSITE_URL`, `API_SYNC_TOKEN` — used to sync the release into the website after publishing
   - `APT_GPG_PRIVATE_KEY` — contents of `dbo-apt-private.asc`
   - `APT_GPG_PASSPHRASE` — only if the key has a passphrase


### Snap Store

1. Create a Snapcraft account and register the name:

```bash
snapcraft login
snapcraft register dbo-studio
```

2. Export store credentials limited to that snap:

```bash
snapcraft export-login --snaps=dbo-studio --channels=stable exported.txt
```

3. Add repository secret `SNAPCRAFT_STORE_CREDENTIALS` with the contents of `exported.txt`.

If a secret is missing, that publish step is skipped with a warning. The Snap file is still attached to the GitHub release.

## Local pack

```bash
sh ./docs/scripts/desktop_build.sh
sh ./docs/scripts/build_snap.sh
```

The Snap config is [`docs/distribution/snapcraft.yaml`](../distribution/snapcraft.yaml). `build_snap.sh` copies it to the project root while it builds, and needs `snapcraft` and a host that can pack a `core24` Snap (`ubuntu-24.04` in CI).
