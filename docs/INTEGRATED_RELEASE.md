# Installation and table setup

The proposed 0.2 release is available for private acceptance. [Candidate installation, upgrade and limitations](RELEASE_0_2.md).

## Install and offer the matching source

Get the [v0.1.0-rc.2 prerelease](https://github.com/cdaters/RetroRealm-Tabletop/releases/tag/v0.1.0-rc.2). Download the release’s revision-named source archive and `SHA256SUMS`. Verify its listed SHA-256 before extracting it into an empty directory. The archive includes the application, installation guide, and original demonstration content. You can also clone the tagged source:

```sh
git clone --branch v0.1.0-rc.2 --single-branch https://github.com/cdaters/RetroRealm-Tabletop
cd RetroRealm-Tabletop
```

Follow [Docker Compose deployment](DEPLOYMENT.md#docker-compose-deployment) and [Corresponding source](DEPLOYMENT.md#corresponding-source). Finish the setup wizard and create a campaign. Manual Shadowdark sheets work immediately. [The Shadowdark guide](SHADOWDARK.md) explains local content and includes original examples.

### Installing from a local review bundle

If your operator has separately supplied the reviewed RC2 bundle and its checksum, verify the checksum and run the following command in the directory containing the bundle. The command reads the local file without downloading software. The public prerelease offers the tagged source archive and checksums.

```sh
git clone -b distribution/0.1.0-rc.2 RetroRealm-Tabletop-0.1.0-rc.2.bundle RetroRealm-Tabletop
```

## Prepare a table

[Create a campaign and invite players](GM_GUIDE.md#creating-and-managing-campaigns). Add a map, choose which tokens provide sight, and [pair a read-only tabletop display](GM_GUIDE.md#pairing-a-dedicated-tabletop-display) to show what the party can see. Each player uses a signed-in window to move their character.

## Branding, upgrades and recovery

See [Appearance and branding](USER_GUIDE.md#appearance--theming) for instance settings and [Updating and rolling back RetroRealm Tabletop](DEPLOYMENT.md#updating-and-rolling-back-retrorealm-tabletop) for maintenance.
