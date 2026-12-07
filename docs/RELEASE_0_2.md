# RetroRealm Tabletop 0.2.0-rc.1

This candidate is in private acceptance. The publicly available version is v0.1.0-rc.2.

## At the table

- **Solo Adventure Toolkit.** Use the Oracle with physical or digital dice, record discoveries in the journal, change between exploration and group or Chaos initiative, and tick opted-in light clocks by round.
- **Game Master Workshop.** Key rooms to the map, link documents and creature references, prepare reusable encounters and treasure, and transfer reviewed resources or private party equipment between campaigns.
- **Immersive Worlds.** Give players individual sight and a shared tabletop view. Remember accepted routes, place sound emitters and environmental zones, trigger a cue, or apply a saved mix. Pair the room display, choose the room speakers and calibrate miniature scale with a ruler.

## Install a private review copy

Use Docker Engine with Docker Compose v2 and a current browser. This rehearsal targets ARM64 on macOS with OrbStack. Use a trusted private network. Reserve separate database and upload storage for each installation. Verify the supplied SHA-256 manifest and extract the source archive into an empty directory. Copy the example environment settings, create independent secrets, and follow [Docker Compose deployment](DEPLOYMENT.md#docker-compose-deployment). Serve the same revision and notices under [Corresponding source](DEPLOYMENT.md#corresponding-source). Check the revision and download from **About & source**.

## Upgrade and rollback

Before an approved upgrade, record the installed revision, image identities, migration head and configuration. Capture one consistent database snapshot and the matching uploads, private registry, configuration, and previous images. Encrypt the backup and verify a restore away from the table. If writers cannot be captured consistently online, arrange a pause with the GM first.

Restore into a fresh private project, compare original records and asset hashes, then run the candidate's migrations and start its matching frontend and backend. Sign in as both GM and player and check ownership, map artwork, doors, inventory and fuel. For rollback, restore the entire matched pre-upgrade set in isolation, check original fingerprints and reopen the previous build. Record or reconcile edits made since the backup before switching traffic.

## Acceptance and limitations

Check one ordinary game, one solo session and the paired display. Portable imports arrive silent. A full restore preserves saved audio timelines. A browser may need a click to play sound. Select one primary room output and mute nearby clients individually. For a one-inch grid, measure four squares on the physical screen after a pan and a reload. They should span 101.6 mm.

Path memory uses bounded observations. Its visible edge can be scalloped. Each player receives only observed terrain. Private content and commercial rulebooks are supplied separately. Physical speaker routing, LAN performance and physical scale depend on the owner's equipment.
