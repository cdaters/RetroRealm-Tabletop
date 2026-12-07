# Future Features & Backlog

<img src="../assets/branding/d20-retrorealm-tabletop-logo-flame.webp" width="96" alt="" />

Public v0.1.0-rc.2 includes the dedicated display, movement controls and character lifecycle. M7–M9 are implemented in the private 0.2 candidate. Future entries describe proposals for owner review.

**How to use this doc:**
- New ideas go under **Backlog** with a short description and any relevant context.
- When work begins, move the entry to **In Progress** with a date and short note.
- When shipped, delete the entry. `CHANGELOG.md` is the record of what shipped;
  keeping a second list here only gives the two something to disagree about.
- When dropped, move it to **Won't Do** with a one-liner explaining why.
- Keep entries terse, and link to a longer plan or PR if more detail is needed.

---

## In Progress

_Nothing in progress._

---

## Known issues

Bugs confirmed in a released version and not fixed yet. Each entry starts with the release it is planned for, which can move as work is scheduled. Most are marked in the code with a `TODO(<area>)` comment at the spot. "Suspected" means read from the code and not yet reproduced. Delete an entry when its fix ships, as with the rest of this file.

### Character sheets

- `after the next release` **The 5E editor gives no box to clear the old Exhausted condition.** A sheet saved before 1.3.0, when exhaustion had no levels, can still hold Exhausted among its conditions. The sheet shows it, and it cancels advantage on initiative, but the editor lists every condition but that one, since it tracks exhaustion by level. It needs the editor to read the old condition into the exhaustion level, at least 1, when the sheet opens, and drop it from the conditions (`FifthEditionCharacterEditor.tsx`).

- `after the next release` **The Horror d100 Skills tab is long to edit on a phone.** Each skill takes two lines there (its name, then its base, value, notes and remove buttons), so a character with a few specialties scrolls through about eight screens, under a header and tab strip that fill the first. It needs a denser phone layout: one line a skill, or categories that fold (`horror-d100/components/SkillsList.tsx`).

### Creatures

- `after the next release` **A Horror d100 creature has no SIZ or EDU.** It keeps its characteristics in the stat block's six score slots, POW in Wisdom's and CHA in Charisma's, so SIZ and EDU have nowhere to go, and its percentile skills sit in the same list as 5E's skill bonuses. It needs a Horror d100 creature model, with its eight characteristics, its damage modifier and percentile skills (`validators/statBlock.ts`).

### Maps

- `after the next release` **Every wall, window and door on the map reaches every player, fog of war or not,** so a player who reads what their browser was sent can learn the layout of rooms their screen still covers. Their browser needs the walls to work out what their characters can see, so changing it is a design question: which walls a player is sent under fog, and what their line of sight does at the edge of what they were sent (`filterMapData` in `utils/spirit-layer.ts`). The GM guide's fog section already says the walls are sent. Since 1.5.4 a player cannot open or close a door wholly under fog.
- `after the next release` **A token dropped past the edge of a map the GM has just made smaller stays where it was dropped on screen.** The server refuses the drop, but the mover's screen, and the screens that watched the drag, keep the token where it was carried until it moves again or the page is reloaded. Other refused drops are put back; this one should be too, judged from the map as the server read it (`handlers/tokens.ts`).
- `after the next release` **A polygon being clicked out in Mapmaker, or a curve not yet bent, is lost on a reload or on leaving the map.** Nothing asks first, and the draft does not keep them. They should count as paint not saved, as a selection you moved does (`paint/usePaintSurface.ts`).
- `after the next release` **A screen can show the walls from before a door was opened, or a wall added, at the moment Mapmaker's Save adds room walls.** The Save sends the map's whole list of walls to every page once it is stored, so a door opened or closed, or a wall added from another device, in between can reach a page first and then be undone there by the older list until the page is reloaded. The stored walls are right. It needs the list sent while the walls are still held for the Save, or a version a page can compare to refuse an older list (`routes/maps.ts`, the walls batch route).

---

## Backlog

### User-facing

- `after the next release` **Animated maps and tokens.** A token can be a GIF, and a WebP map or token is accepted whether or not it is animated, but on the map both stay on their first frame: in tests in Chrome 153 and Firefox 156 a canvas drew only the first frame of an animated GIF, WebP or PNG, however often it repainted, so playing one needs the browser's frame decoder (`ImageDecoder`, in Chrome and in Firefox from about 133, not in Safari) drawing each frame into the map layer, with a still picture where it is missing. An animated picture carries no script, so the guards that matter stay as they are: the content check, the image library limited to its PNG, JPEG, WebP and GIF readers (`utils/sharpInput.ts`), and the page's security policy. Since 1.5.4 an upload or import of a map, token or avatar is refused over 16,384 pixels on a side, and an animation over 1,000 frames or over 200 million pixels across its frames for a map (50 million for a token or avatar), read from the picture's header before anything is unpacked (`utils/pictureLimits.ts`). Needs: a map-layer playback hook (current frame and one ahead, frame durations, loop count, closing every frame), paused under reduced motion, in a hidden tab and by a per-viewer Pause button; a decision on tokens, whose layer would repaint at the frame rate; and, before accepting animated PNG (refused today as `image/apng`), a frame count read from its `acTL` chunk, since the image library does not report an APNG's frames and it would pass the limits unchecked. Large animated maps cost every player a lot (a 4,096-pixel frame took over 150 ms to decode in a test), so the guides would advise modest sizes. The map's layers are now drawn at the screen's pixel ratio, the rework this was waiting for. Today, animated token pictures also play forever in the Token Roster, the Token Manager and the token hover card, whatever the reduced-motion setting.
- **Sound effects.** Dice-roll and notification audio. Needs: a small library of royalty-free sounds bundled in `frontend/public/sounds/`, a `useSound()` hook, and an opt-in toggle on the profile page. The toggle was removed on 2026-04-27 because no audio existed; restore it together with this feature.
- **Browser notifications.** Desktop alerts when it's a player's turn (initiative tracker), or when chat activity happens while the tab is backgrounded. Needs: `Notification.requestPermission()` flow, a per-user opt-in toggle, server-side hooks for turn change + chat broadcast events. Removed alongside sound effects on 2026-04-27.
- **Per-user default dice color.** Surface a color in the dice picker so a player's rolls visually stand apart in the dice panel. Needs: pass the color into the dice log (`DiceRoller.tsx` and `DiceResult.tsx`) and the socket roll payload metadata, then re-add the color picker on the profile page. Removed on 2026-04-27 pending the renderer wiring.
- **Chat and dice in one view, as a per-user choice.** Chat and the dice log are separate tabs, each with its own history, and that stays the default. Some players, on a phone especially but on a computer too, would rather see both at once: the two side by side or stacked in one split panel, or one merged timeline. Needs: a per-user setting (on the profile page, or a toggle in the panel), a split or merged view in `SessionPanels` that works on the desktop and in the phone layout's sheet, and a decision on how the chat's unread count and secret rolls show when the two share a view. Both histories stay stored and loaded as they are.
- **Bulk character export as a ZIP.** The app exports one character at a time, with **Export as JSON** on the Characters page. A bulk export needs a way to pick several characters, a fetch of each one's sheet (the Characters page loads only summaries), and a ZIP library such as JSZip, which is a new dependency.
- **Merge the hardcoded starter templates into the character template library.** `backend/src/utils/character-templates/` holds two presets per system, a blank sheet and one example character, as source constants served by `GET /api/characters/templates/:gameSystem/:templateName`, and the New Character dialog lists them a second time (`NewCharacterModal.tsx`), while user-published templates live in the database. Two systems for one idea. Folding the presets in as seeded, admin-owned rows would leave one browsable list and one endpoint. `getBlankTemplate` in that directory is called only through `getBlankCharacterTemplate` in `validators/game-systems/index.ts`, which only tests call.
- **NPC chatbot / asset generation (AI).** No code yet. The `@anthropic-ai/sdk` dependency was removed before v1.0.0 launch (it was installed but unused, and shipping it left an open `npm audit` finding). When this feature work begins, re-add the current major of the SDK and introduce `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` env vars at the same time so they enter the codebase together and never sit around as dead config.
- **Show PDFs inside CozyVTT in every browser.** The document reader shows a PDF in the browser's own viewer, in a frame sandboxed without `allow-same-origin`, which keeps the session cookie away from anything the viewer runs. Only Firefox on a computer shows a PDF there. Chrome and Edge block their viewer in such a frame, Safari leaves it blank, and phones do not show a PDF inside a page at all, so since 1.5.4 the reader offers those browsers **Open this PDF in a new tab** in place of the frame (`pdfShowsInFrame` in `DocumentReader.tsx`). Needs: a viewer that renders pages itself inside the sandbox, such as PDF.js (a new dependency), measured against the Content-Security-Policy and checked in each browser, before the frame is relaxed in any way.
- **EPUB and other document formats in the library.** #39 asked for "PDF and standard e-reader formats"; the library shipped with PDF, plain text and Markdown, which a browser can show on its own. EPUB cannot: it is a zip of XHTML that needs a reader library (`epub.js` or similar), and every one of them renders the book's own HTML inside an iframe through `blob:` URLs, which means loosening the Content-Security-Policy the whole instance runs under, and trusting a third party to sanitise a file an anonymous user uploaded. That is the one genuinely risky part of the original request, and it is separable, so it waits. **Revisit if** people ask for it with real books in hand; the answer will hinge on finding a reader that renders into a sandboxed frame without `allow-same-origin`, and on measuring what the CSP change exposes.
- **Admin upload UI for instance branding (logo / favicon / mascot).** The backend already accepts `customLogoUrl` / `customFaviconUrl` / `customMascotUrl` on `SystemSettings`, as paths this instance serves, and `ThemeContext` reads them and dynamically swaps the favicon when set. What's missing is a file-upload form on the Admin → Appearance tab so an instance operator can swap branding at runtime without redeploy. Until then, operators replace the defaults at `frontend/public/default-logo.png` and `frontend/public/default-mascot.png` and rebuild.
- **A per-user storage quota, as an admin setting.** Nothing limits how much one account uploads in total; the upload rate limit slows a script, and the Admin Panel's System Overview warns once the disk holding the uploads is over 80% full. A quota would sum each user's `Asset.fileSize` before accepting an upload, with a limit set in **Admin → Settings**, off by default so no upgrade starts refusing uploads. It needs a column in `SystemSettings` (a migration), the check in the upload, typed-document and UVTT routes and in campaign import, and a clear refusal saying how much space the user has left.
- `after the next release` **Disable an account.** An administrator can approve an account but cannot suspend one; the choices today are deleting it, which removes its characters and notes, or resetting its password. A disabled account would keep its data and could not sign in until an administrator enables it again. A password reset would not undo it, and the automatic sign-in lock would stay a separate thing that clears itself. It needs a field on the account (a migration); the check at every way in (password sign-in, the two-factor step, existing sessions, live table connections, password reset and invitations); disabling to end the account's sessions and live connections at once; the rule that keeps an instance from losing its last administrator; a message shown only after the right password, so no one can test which accounts exist; a reset request that answers as usual and sends nothing; a decision about campaigns a disabled account runs as GM; and a line in **Admin → Activity**.
- `after the next release` **A history of character saves.** ([#41](https://github.com/CheekyChinchilla/CozyVTT/issues/41)) A save replaces the sheet, so an edit made by mistake, or a save from a page left open, cannot be taken back. Keeping earlier versions needs a table of its own (a migration), a decision on how many to keep and for how long, and a way to look at one and restore it.
- **Item and spell lists shared across a campaign or the instance.** ([#56](https://github.com/CheekyChinchilla/CozyVTT/issues/56)) Each sheet holds its own items and spells, typed in by hand.
- **The app in other languages.** ([#30](https://github.com/CheekyChinchilla/CozyVTT/issues/30)) Every word the app shows is written into its code in English. Translating it means gathering them into per-language files and choosing a library to read them. Not planned yet.
- **Each start looks through every Horror d100 sheet for one an older version stored.** The database does the looking and no sheet is loaded, so it cannot stop a start, but it took about 7 seconds over 512 MB of sheets. A stored mark that the instance has none left would skip it.
- **Maximum hit points, power points and Sanity a GM can type on a Horror d100 sheet.** The sheet works the three out (from CON and SIZ, from POW, and from Knowledge (Blasphemous Lore)) and shows them without a box, though the sheet stores them so that a GM may change them. A group using the open d100 rules' Total Hit Points option, CON plus SIZ undivided, cannot hold that maximum through the editor, and neither can a GM who rules a character's maximum up or down. It needs a box for each, a way to say the number is the GM's and no longer follows its characteristic, and the roster's hit point bar reading the same number.
- **Easy and Difficult rolls on a Horror d100 sheet.** A Horror d100 sheet has no **Roll mode**: a roll is a single d100 against the full chance. The open d100 rules double the chance of an Easy roll and halve a Difficult one, and give a special and a critical success at a fifth and a twentieth of the chance. A menu on each stat could offer the two, and the dice could say which level a roll reached. This replaces the entry for an extra tens die.

- **Shared card decks.** Explore a small deck service when a supported table needs it. Define shuffle, draw, discard, undo and private hands across reconnects and exports.

### Instance operations

- **Read-only server log viewer.** Build separately from the existing admin activity log. Limit access to administrators, redact secrets, bound and page the output, and use configured application log sources. Keep the Docker socket out of the web app.

### GM tools

- **Let the GM read whispers, as a campaign setting.** A whisper is for its two people alone, and the GM sees one only when they are one of them. Some tables may want the GM copied on whispers between players, to keep the game's secrets in one place or to watch for harassment. A **GM can read whispers** setting in **Campaign Settings**, off by default, would make the GM one more reader, on the live message (`handlers/chat.ts`) and in the chat history (`GET /api/campaigns/:campaignId/messages`), and the **To** list would then say "Only you, Mara and the GM can see this". It needs a column on `Campaign` (a migration). Build it if tables ask.
- **Equipment-backed player lighting.** Verified in development in M3.1.8. Players can light, carry, drop and transfer equipment, and use oil with lanterns. Magical Light still needs target and duration adjudication.
- **Shadowdark content adoption.** Development supports explicit legacy gear adoption, versioned equipment and feature snapshots, stack sizing and manual slot overrides. Comparing a saved definition with a later source revision remains planned.
- **Administrator-managed offline Shadowdark packs.** Admin preview, atomic installation, source sharing and campaign configuration are implemented in development. Editable custom definitions remain planned. Keep published software separate from privately maintained content. Confirm each Core, Cursed Scroll, third-party or custom source's actual categories and permissions. Add definitions for ancestry, class, background, deity, language, features, talents and tables, patrons and boons, resources, spell lists, gear, creatures, advancement, pregens, treasure and encounters incrementally. Preserve snapshots and native JSON after a source changes.
- **Shadowdark content in the Creature Library.** Development includes campaign-scoped local pack import, native stat blocks, source and level filters, duplication, editable custom copies and token placement. Broader catalogs and complex attack automation remain open. Preserve existing creature and token snapshots when a pack is disabled or replaced. Keep ordinary browsing and placement offline.
- **Shadowdark character building and advancement.** M3.1.9 development includes a shared character and template builder for guided and random level-zero and level-one creation, physical or digital dice, review and native JSON. Comprehensive advancement and external adapters remain planned.
- **Map-only tabletop display.** The private M4 branch has a campaign-paired read-only screen, combined eligible vision, fullscreen, permitted overlays and optional GM camera follow. Physical-table adoption is documented in the GM Guide.
- **Regional daylight.** Let GMs draw daylight polygons around dark interiors, respecting walls, open entrances and carried lights. Time-of-day integration is optional.
- **Further controller actions and a portrait pin.** Review attack, spell and item permissions separately from the ability checks verified in development. A per-token portrait pin would let identical images follow different update policies.

- **Keep a creature's token picture from players until it is on the table.** A map's picture stays out of a player's Asset Library until the table is on a map using it (`mapPictureHidden` in `backend/src/services/permissions.ts`), but token pictures are listed to every member at once, so the picture of a creature uploaded into the campaign's library for a later scene shows there before the creature appears. Token pictures would need a rule of their own: listed for a player while a token on the current map, a character or a template in the campaign uses it, or while they uploaded it.
- **GM soundboard.** The private listening workshop can run music and four ambient layers together. The private workshop also supports named soundboard effects and saved mixes per map. The paired display can play the public-party mix and use a measured physical grid.
- **Positional and zone-based environmental audio.** The private workshop supports four fixed or polygonal sources per map. Eligible listeners hear their own mix with optional closed-wall attenuation. The paired display uses the public party.
- **Secret doors and keyed GM locations.** Design filtered geometry and reveal transitions before exposing markers or door state. Keep keyed location content GM-only until deliberately shared.
- **Portable adventures and map packages.** Extend existing campaign archives and Universal VTT map exchange where they leave gaps for selective reuse, shared dependencies, private assets and merge previews.
- **Reveal an obscured token to one player.** Obscure Identity is all-or-nothing today. A Perception roll that lets one player make the creature out, while the others still see a shape, needs a per-player reveal kept on the server, the way explored memory is kept per user.
- **Per-token vision.** Verified on the private M4 feature branch. The GM can disable a placed token as a viewpoint while preserving its controller and darkvision radius. The paired display uses its own party projection and GM camera.
- **Remember the route a token actually travelled.** Private M9.2 adds a per-map option to remember accepted routes using the server's terrain mask. Ordinary maps default to destination-only behavior. Player and paired-screen memories are separate. Hardware acceptance remains pending.
- **Wall collision (`wallsBlockMovement`).** Previously implemented and removed due to bugs. A new server-authorized design should cover token footprints, diagonal paths and corners, closed doors, open passages, windows, GM repositioning and hidden geometry.
- **Auto-detection of walls from map images.** LLM, contour, and trace approaches all failed previously. Treat any future attempt as new R&D, not a continuation.
- **Paint over an uploaded picture.** Mapmaker is meant only for a map drawn in CozyVTT, whose picture is tagged `cozyvtt-drawn-map`, and for a map with no picture. Adding a door or a passage to an uploaded map picture would need the picture copied into the campaign's library first, so the uploaded file is never changed, and a limit on how large a picture opens to paint on a phone.
- `after the next release` **Layers for Mapmaker.** A floor and a detail layer, flattened on save, so a floor's texture can be changed under what is drawn over it; only if GMs ask for it after using Mapmaker.
- `after the next release` **A room's walls move with it under Select.** Select moves a picture's pixels only, so a room drawn and not yet saved leaves its walls where it was drawn (the GM guide says so). The walls waiting for Save that lie inside a lifted box could move and resize with it, and go back with it on Undo.
- **Add room to a drawn map without stretching it.** Edit Map's **Width** and **Height** stretch a map's picture, a drawn one's too, and move its walls and lights with it. Growing a drawn map by squares, with the new ground blank and everything already on it left in place, needs the picture made larger in the browser and the fog of war kept for the squares that were there.
- **A token template that keeps its facing.** A token placed from a template always faces the default way, because `TokenTemplate` has no rotation column. It needs one (a migration), the template editor and the placement.
- **Hex and gridless maps.** ([#104](https://github.com/CheekyChinchilla/CozyVTT/issues/104)) Every map is a square grid, and a token always lands on its squares. Each person can hide the grid lines with **Toggle Grid**, which helps on a picture printed with hexes or with no grid, but tokens still snap. The smallest step, a switch on a map to place its tokens anywhere, needs a setting stored on the map (a migration) and more besides: the server checks a token's position as whole squares, and what a token covers, the fog of war, moving a token with the keyboard and measuring all count in squares. A hex grid needs its own coordinates, drawing, distances and spell areas.

### Polish / tech debt

- **Stop sending the GM's hand-over under its old name.** 1.7.0 sends
  `campaign.gm.transferred` and, for that release only, the same payload as
  `campaign.dm.transferred`, both with `previousDmId` and `newDmId` beside
  `previousGmId` and `newGmId`; `GET /api/invitations` names the GM as `dm`
  beside `gm` the same way. The release after drops the old event, the two
  old fields and `dm`, with an API note. Old values sent to the server stay
  accepted for good, the `PUT /api/campaigns/:campaignId/dm` path among them.

- **Player fog as a cached raster.** A player's fog is drawn on the overlay
  layer (so walls, doors and glows sit under it), one filled rectangle per
  unrevealed cell, and the overlay repaints on every mouse move. On a very
  large, mostly fogged map that is tens of thousands of rectangles per hover.
  Not measured to be slow at the sizes maps here have; if it is, draw the fog
  once into an offscreen canvas invalidated on reveal, as the lighting mask
  already is, at one pixel per cell scaled with smoothing off.

- **Move the database to a current PostgreSQL major.** The stack runs
  `postgres:15`, chosen at 1.0.0 and supported upstream until November 2027.
  Nothing in the app needs a newer server, and the client tools in the backend
  image are pinned to the nearest major this Alpine packages so backups stay
  restorable. What makes the move its own piece of work is the upgrade path: a
  data directory is specific to its major, so a newer image refuses to start on
  an existing volume and `docker compose up -d --build` would leave every
  self-hoster down until they dumped and reloaded by hand. The move needs a
  one-shot step at container start that notices a 15 data directory, dumps it,
  initialises the new cluster, loads the dump, and deletes nothing until the new
  cluster verifies, rehearsed on a seeded instance the way 1.5.0 was. Prisma's
  supported server range has to be checked for the target major first.
  The same release is the time to make the database container's filesystem
  read-only, as the backend's, the frontend's and the proxy's are, once the
  new image's first start and the dump-and-reload step are proven to write
  nowhere but the data volume and `/var/run/postgresql`.
  **Do** before 15 leaves support; **revisit** sooner if a feature needs it.

- **Move the remaining libraries to their current major versions.** Every
  other library is on its current major version; the changelog of each
  release says which moved. **Done** in 1.7.0 for reading archives: yauzl in
  place of unzipper. Dependabot opens a pull request for each new
  major version, apart from those `.github/dependabot.yml` holds back.
  **Do** Prisma 8 next in the data layer: it is a rewrite and still a release
  candidate, so wait until it is stable with a patch release or two, and move
  to the `prisma-client` generator with it. **Defer** TypeScript 6.1 and 7
  until typescript-eslint supports them, and for 7 the backend's ts-jest too.
  **Defer** argon2 0.45 until its upstream bug in the order of its hashing
  parameters is fixed. jsdom 31, a test tool, comes through Dependabot once
  its two weeks of waiting are up.

- **Small database changes to make with the next migration.** Each of these is
  a change to the database too small to be a release's only migration. The
  next release that changes the database anyway, the move to a current
  PostgreSQL major at the latest, should take them, each in a reviewed,
  data-preserving migration. 1.7.0's migration took the renames this list
  also held (the game systems' and the GM's stored values, the retired
  system's value, the Horror d100 sheet's stored keys and the schema's
  comments; see its changelog) and left these, to keep that migration to
  what the renames needed:
  - Indexes for foreign keys that no index starts with:
    `Message(userId)`, `DiceRoll(userId)`, `MapExploration(userId)`,
    `CreatureFavorite(creatureId)`, `PersonalNote(campaignId)`,
    `DiceMacro(campaignId)` and `CampaignInvitation(campaignId)`. Deleting an
    account or a campaign reads through each of those tables in full, and chat
    and dice history grow for as long as an instance runs. Not slow at the
    sizes seen so far.
  - The two indexes that repeat a unique index on the same column:
    `User_email_idx` and `PasswordResetToken_token_idx`. They cost every write
    to those tables and speed up nothing.
  - `Map.baseLayerUrl`, which every create, update and import has set to the
    same address as `imageUrl` since 1.0. Its readers (who may see a picture,
    what uses an asset, the campaign export) move to `imageUrl` first.
  - `SystemSettings.timezone`, which nothing reads since setup stopped asking
    for it.

- **A backup of tens of thousands of uploaded files is slow to make.** yazl,
  which writes backups, looks through every entry before the one it writes
  next, so the time grows with the square of the file count: about 3 seconds
  for 10,000 files, 18 for 40,000, a minute for 80,000 and two minutes for
  100,000, the most a restore takes, against about 9 seconds for 40,000 with
  archiver, which wrote them before. Memory stays small: 275 MB at 100,000
  files, inside the backend's 512 MB. On a slower host, such as a Raspberry
  Pi, a large instance's backup could pass the 600 seconds nginx gives the
  request, and **Create Backup** would then report a failure while the
  backend finished the backup later. Remembering where the first unfinished
  entry is would make yazl's cost grow in step with the count: report it
  upstream, or write the backup with a writer that has no such cost.
  **Do** if a large instance's backups grow slow; nothing is wrong at the
  sizes seen so far.

- **Dice macros shared by the GM.** #47 asked for personal saved rolls and got
  them. A GM may well want a table-wide one, such as "Random weather, d100",
  that everyone can click without each person saving it themselves. The storage would
  take it: a nullable `userId` for campaign-wide, or an explicit `shared` flag on
  `DiceMacro`. What it really adds is a visibility axis and the permission
  question that comes with it, plus deciding what happens to a shared macro when
  the GM seat moves. **Revisit if** people ask; the personal version covers the
  cases in the original request.

- **Two or more GMs in one campaign at the same time.** Raised alongside #33,
  which asked to *move* the GM seat and got that; sharing it is a different and
  much larger job. The schema has no rule against it: one GM is kept by route
  code, which since 1.5.2 reads and changes the seat in one serializable
  transaction (`backend/src/utils/serializable.ts`). Promoting a second GM is
  refused, a hand-over steps down every GM, and a GM cannot be demoted,
  removed or have their account deleted. Relaxing those checks is the cheap
  part. The expensive part is the code that treats the GM as one person. The
  live table compares the GM role on dozens of lines and the frontend on over
  a hundred, and most of those are checks any GM would pass, but some are not: who
  controls initiative, who the fog is drawn for, which single person a "GM
  rolled" attribution names, and `campaignGmMembership` in
  `frontend/src/utils/campaignRoles.ts`, which returns one GM. Ownership would
  need rethinking too, since a hand-over leaves `Campaign.ownerId` as it was.
  **Revisit if** people actually ask to co-run games. The hand-over added for
  #33 covers the cases reported so far (handing off, stepping back, an agent GM
  narrating while the owner plays).

- **Horror d100 creature stat blocks.** Creature rolls are
  dispatched per game system (`buildNpcRolls` in `frontend/src/utils/npcRolls.ts`),
  and this one offers no rolls at all, since a d100 game has no d20 rolls,
  ability modifiers or proficiency bonus to compute from.
  Its NPC tokens fall back to the free-form custom roll input, which works but
  leaves the GM doing the arithmetic. Doing this properly means a creature
  shape of its own, with characteristics and percentile skill values, plus its
  own stat block editor and viewer. It has no SRD seed data to test against. See the "Creature and
  NPC stat blocks" section of `docs/GAME_SYSTEMS.md` for where the branch points
  are.

- **A shared character-sheet header / action bar.** Each system editor (5E,
  Fantasy d20, Horror d100) draws its own header: the Save and Cancel
  cluster, the palette button, the colour presets and the name and token
  picture fields, with no shared component between them. The Flexible editor
  repeats Save, Cancel and the token picture. (The colour presets are shared:
  each system's view and editor read one `colorPresets.ts`, and the header
  text colour comes from `utils/themeColor.ts`.) 1.2.2 fixed three separate
  duplicate-control bugs that all had the same shape, a page or modal drawing
  Save, Cancel or Edit that the sheet already draws, plus an overlap that had
  to be corrected in three files where one should have done. The rule that
  resolved them is worth keeping: **the sheet owns Save, Cancel and Edit;
  whatever hosts it does not repeat them.** Extracting a shared header would
  make that structural instead of a convention, and would stop the next system
  added from inheriting the same layout bugs.
  `frontend/src/components/character-sheets/types.ts` holds the props contract
  the extraction would build on.

- **Reassigning a character to a different player.** The roster's right-click
  menu carried a "Reassign to Player" entry that only ever showed "not yet
  available"; it was removed in 1.3.0 so that it no longer advertised a control
  that did not exist. There is no endpoint behind it either:
  `POST /api/characters/:id/assign` moves a character between *campaigns*, not
  between owners. Building it means a new route (GM only, target must be a
  member of the same campaign), moving the character between both memberships'
  `characterIds` as well as changing `userId`, and a player picker with explicit confirmation. Preserve sheet ID, associated tokens, equipment, carried lights and existing controller permissions.

- **Fantasy d20 strikes worked out from their parts.** A strike stores its
  attack bonus as typed, beside a proficiency rank, an attribute and an item
  bonus that the editor shows only as a hint ("Rank, attribute and item give
  +7"). Deriving the bonus, as AC and skills are, needs boxes for the
  attribute and item bonus, which the editor does not edit, and would change
  every stored strike's bonus, so it waits for its own change.

- **`docs/API_REFERENCE.md` covers 86 of the 171 routes.** Deliberate: it is a
  hand-written guide to the endpoints people ask about, and
  `backend/docs/API_DOCUMENTATION.yaml` is the complete list.
  `scripts/spec-coverage.py` enforces the split and prints the current counts:
  the spec must be complete, and the guide must not invent routes. Worth
  revisiting only if the guide starts being treated as exhaustive again.

- **Campaign creation is uncapped, so the per-campaign notes limit is not a real
  ceiling.** A personal note is capped at 100,000 characters and 200 notes per
  person per campaign, but nothing limits how many campaigns one account can
  create, so the storage bound can be walked around by making more of them.
  1.5.2 caps characters (1,000) and published character templates (500) per
  account, and leaves campaigns uncapped. The same holds for every
  per-campaign limit, notes included, and capping campaign creation is a
  product decision, since it would affect legitimate users, so it was left
  alone when notes were added.

- **CI holds back only pull requests into `main`.** `.github/workflows/ci.yml`
  runs on every push to `dev` and `main` and on pull requests into them. A
  ruleset in the repository's settings keeps a pull request into `main` from
  merging until the Frontend, Backend, Docs, Dependency advisories and
  production images jobs pass. A push to `dev` is not held: CI only reports
  a failure there. Holding `dev` too would need a ruleset like `main`'s and
  every change landing through a pull request. **Revisit if** more people
  start pushing to `dev`.

- **Serving the frontend from a folder, like `example.com/cozyvtt/`.** Asked for
  in #36 by a Traefik user; a subdomain works today and is what the deployment
  guide now points people at. The easy 10% is Vite's `base` and a router
  `basename`. The other 90% is that asset addresses are mostly *stored in the
  database* as `/api/assets/{type}/{id}` (`backend/src/utils/asset-urls.ts`;
  token templates keep a bare id) and read raw at roughly 35 render sites.
  Writing the prefix into storage puts deployment configuration into user data:
  a backup restored onto a root-mounted instance would have every picture
  broken. It also breaks `normalizeAssetUrl`'s `startsWith('/api/assets/')`
  guard. Adding it at render time leaves a rule spread across 35 places that
  can only be violated silently, on a layout nobody here runs. Note also that
  `base` is **build-time**, so the runtime env var the issue asked for cannot
  do it, and the path would end up recorded in four or five places that fail
  as a blank page whenever two disagree. Roughly 4-6 days including browser
  tests of the prefixed layout on top of the smoke tests in `frontend/e2e/`.
  **Revisit if** more people ask, or if asset storage is reworked for another
  reason. The prerequisite is storing bare UUIDs in place of URLs, for which
  `extractAssetId` already exists on both sides (the backend's checks for a
  UUID, the frontend's takes the last part of the path) and
  `backend/src/scripts/migrate-asset-urls.ts` is the precedent, in the opposite
  direction.

- **A database role that is not a superuser.** The backend uses the role the
  PostgreSQL image creates from `DATABASE_USER`, a superuser, which can run
  programs in the database container (`COPY ... TO PROGRAM`) and read its
  files; the restore's statement checks in `backend/src/utils/pgRestore.ts`
  are not a sandbox. A role that owns the schema without being a superuser
  would close that off for a malicious backup and any future SQL injection.
  It needs an init step that creates the role on existing installs with no
  manual step, `DATABASE_URL` pointing at it, and the restore reworked to run
  without superuser rights. Recorded in `SECURITY.md`.

- **Serving the backend from a different address than the page.** `.env`
  offered `VITE_API_URL` and `VITE_SOCKET_URL` for it until 1.5.2, but only
  sign-in and the API ever worked that way: the page's Content-Security-Policy
  allowed another address for `connect-src` alone, helmet's
  `Cross-Origin-Resource-Policy: same-origin` refuses a picture loaded from
  another site, and the map canvas loads images with `crossOrigin='anonymous'`,
  which leaves the session cookie off, so every asset route answers 401. The
  offer was withdrawn in 1.5.2, and in 1.5.3 the production image stopped
  taking the two as build arguments and stopped writing them into the page's
  policy; the client code that reads them remains, for a build outside Docker.
  Making it work needs the build arguments back, the extra origin in
  `connect-src`, `img-src`, `media-src` and `frame-src`, a `same-site` or
  `cross-origin` resource policy when `CORS_ORIGIN` differs, `use-credentials`
  on canvas images, and a test that renders the policy with an address set.
  **Revisit if** someone needs it with a setup a proxy cannot cover.

- `after the next release` **The campaign header on an iPad on its side.** Since its
  icon buttons grew to 44 pixels for a finger, the header takes two rows on an
  iPad held sideways, about 45 pixels of the map's height. Tighter gaps between
  its icons on a touch screen would bring it back to one row, if a check on a
  real iPad finds the lost height matters.

- **Roll from a character sheet with the keyboard.** A sheet's rollable
  stats roll on a click or a tap, but none of them takes the keyboard's focus,
  so a keyboard user cannot roll from a sheet at all, and **Roll mode** only
  sets how the next click rolls. Each rollable row wants to be a control that
  **Enter** rolls, with its roll menu on the keyboard too, in every system's
  view.

---

## Shadowdark follow-up

- Additional source packs can extend generation, advancement, mount equipment, magic items, treasure and encounter tables. Fixed-rank elementals and independently tracked hydra heads have verified private pack representations. Automatic regrowth, a single linked multipart counter and mounted inventory remain future work. Adventure-specific content remains outside the current work.
- Batch gauntlet creation and advanced patron or situational talent automation remain future work. Each replacement character can currently be reviewed and created individually.

### Planned development sequence

- **M4 dedicated tabletop display.** The paired display provides campaign-scoped read-only access, combined eligible party sight, per-token vision, safe reconnects, a camera controlled by the GM and optional readable presentation overlays.
- **M5 movement and environmental interaction.** The private M5 branch adds opt-in server collision, movement paths, footprint-aware door reach and GM-revealed secret doors. The 0.2 candidate records accepted routes and projects regional illumination for each eligible audience.
- **M6 character lifecycle.** The private M6 branch adds consent-based ownership handoffs, level-by-level reviewed creation and advancement, and a versioned offline Shadowdarklings adapter. ShadowDork needs a verified character-file example. Revision recovery still needs an inventory-aware restore that preserves deployed items and running fuel clocks.
- **GM preparation and campaign portability.** The private workshop supports keyed rooms, encounters, treasure and mount cargo. Private party export and destination ownership review preserve the relevant equipment and map links.
- **M7 · Solo Adventure Toolkit, verified in private development.** The integrated toolkit includes multi-system [random tables](GM_GUIDE.md#random-tables), optional SoloDark rules, the Oracle, prompts, journals, group initiative and Chaos Mode, round-based lights, luck, solo party management and procedural exploration.
- **M8 · Game Master Workshop.** The private candidate includes keyed locations, encounters, treasure, adventure packages and archive recovery of deployed equipment and fuel.
- **M9 · Immersive Worlds.** The private candidate includes regional lighting, accepted paths, layered audio, emitters and zones, soundboards, saved mixes and tabletop calibration.

### Atlas VTT reference opportunities

- **M8 · Keyed maps and bounded dungeon preparation.** Save map-linked room and encounter records behind GM permissions. Prototype deterministic room-and-corridor geometry in Mapmaker with server-side disclosure. Evaluate cavern layouts and stair links after square-grid tools and archive recovery work together. Keep hex coordinates, snapping and distance as a separately tested dependency for maps that opt in.
- **M8 · Treasure in private development.** Reusable parcels support linked rooms and encounters, reviewed paper shares and transactional digital Shadowdark awards. Include parcel links and award history in the appropriate package and archive workflows.
- **M8 · Encounter preparation in private development.** GM groups, keyed-room links, table results and reviewed placement share the native map and token workflow. Extend adventure packages and campaign archives to remap their dependencies and restore their records.
- **M8.5 · Portable tables.** Campaign GMs can export selected random tables and their dependencies, review incoming tables and resolve conflicts before importing. Named packages from one campaign can share table dependencies. GMs can compare table editions and choose the installed or incoming result. Room packages can carry keyed text, linked rooms and self-contained treasure to independent maps. Prepared maps with artwork, linked documents, encounters and cross-origin re-export are available. A package cover preview remains planned.
- **M8 · Preparation and collection transfer.** Separate playable maps can use the same base picture. The GM can open a linked document or heading, inspect a stat block, prepare an encounter and pin up to four room references. Package review lists the selected resources and their dependencies.
- **Later workflow refinements.** Evaluate guided manual grid alignment, independent visibility and snapping controls, bulk asset and stat-block intake, optional token framing, waypoint measurement, and local dice appearance, speed and result-only preferences.
- **M9 · Sound and environmental projection.** In the private workshop the GM can combine primary music, four ambient layers, four fixed or regional map sources, and a prepared soundboard effect. Saved mixes are reviewed per map. The paired display can play the public-party mix while remote participants retain their own audio controls.
- **M9 · Physical tabletop scale.** The private display supports named ruler-measured profiles, configurable millimetres per square, camera following and a separate fit mode. Owners verify the physical result on their own screen. Consider automatic grid detection, configurable toolbars, hardware shortcuts, mobile GM controls, external sheet adapters, scene snapshots and linked documents after their prerequisites are verified. Keep optional Creative Commons resources in separately attributed packs.

### Collection portability and later development

- **M8 equipment.** Awarded physical copies retain their identities, identification, charges and reviewed armor, weapon and while-worn ability effects. Mounts and companions keep independent sheets and cargo. Conditional effects and additional Cursed Scroll procedures still need individual rules review.
- **M8.6 recovery.** The private campaign archive can restore party sheets after explicit owner and controller review, including physical inventory, held and dropped equipment lights, remaining fuel, shared cross-map clocks, and historical awards and encounters. Private keyed rooms and linked headings, pictures, parcels and pending discoveries can travel together. The receiving GM reviews disclosure again.
- **Workshop collections.** Keyed-room collections carry linked text or Markdown, headings, related rooms, campaign creature definitions, NPC templates, pictures and self-contained treasure. A compact scene can carry its base picture, scale and walls into independent playable maps. The GM can compare room fields, parcels and encounter wording. An identical picture can retain its local name. Replacing changed file contents or encounter rosters requires reference tracking for affected rooms, headings, placed tokens and other users of the resource. Larger maps and additional scene layers remain open.
- **M8 acceptance.** A two-player game has been exercised from preparation through play and native recovery, including a partly spent weapon, a mount, shared light, repeat awards and failed-import rollback. A GM can review a room picture and share it with selected campaign seats and the paired display. Conditional, narrative and set-based equipment effects remain GM rulings. A seeded square-grid dungeon requires server-filtered geometry and map artwork so unexplored rooms stay private on initial load and reconnect.
- **M9, planned.** Extend native lighting, movement and Atmosphere for regions, sound zones and a primary tabletop speaker. Evaluate physical scale with a ruler on the actual display.
- **M10, future.** The RetroRealm Vault would offer optional original, independently attributed collections from local files, GitHub releases or owner-selected download locations. Preview version and checksum before installation. Further work includes reviewed collection updates, square and hex grid alignment, waypoint measurement, token framing and bulk artwork matching, XLSX and PDF tables, linked levels and scene snapshots, and configurable dice appearance and result-only rolls.
- **M10–M11, design only.** Explore documented interfaces for declarative systems and stat blocks, widgets, generators, importers, asset providers, and Stream Deck or mobile controls. Keep basic play available in the native application. Include keyboard and touch access in each workflow.

## Won't Do

- **Player Preview offering only the players' token menus.** A right-click in Player Preview on a creature hidden from the previewed player opens the GM's menu for it. The GM is still the GM while previewing and should be able to do GM things from there.
- **Obscuring tokens automatically by light.** Dim light is lightly obscured in the rules (disadvantage on Perception) and darkness is heavily obscured (effectively blinded); there is no half-seen state in between for an automatic blur to stand for. It would also fight the GM's manual switch, flicker as tokens move, and do nothing on any map that already exists, since those have Global Illumination on.

### Future game-system profiles and platform maturity

| Area | Planned work |
| --- | --- |
| M10 exploration preparation | Prepare gridless play, procedural dungeons, and incremental SoloDark discovery with spoiler-safe reveals. |
| M10 character recovery | Review inventory-safe revision restore and additional character interchange formats. |
| M10 maps and exploration | Support both hex orientations, snapping, distances and keyed hexes for regional play. Evaluate linked stairs, transitions and multilevel snapshots. Extend procedural work to caverns, forests and wilderness. |
| M10 content interchange | Preview bulk Markdown or YAML creature notes and preserve source and license metadata. Evaluate Atlas and Obsidian interchange, artwork matching, optional audio packs and reviewed multi-resource updates. |
| M10 system profiles | Define versioned roles, fields, layouts, dice, conditions, resources and presentation defaults. Evaluate profiles for Old-School Essentials, Basic Fantasy RPG, B/X, BECMI, Rules Cyclopedia, Dungeon Crawl Classics, Cairn and homebrew. Document separately which systems have presets, sheets and tested automation. |
| M10 table presentation | Evaluate optional rings, elevation, moving auras, resource bars, roll favorites and animation preferences. Keep keyboard, touch and result-only play available. |
| M11 extensions | Specify versioned, permission-scoped interfaces for sheets, creature layouts, widgets, rolls, generators, importers, asset providers and hardware controls. Start with bounded declarative files and reviewed imports. Keep active sheets and campaign rules pinned to their accepted version. |
| M11 operations | Verify accessibility, performance, authorization, upgrades and recovery against supported versions before extending the platform. |

System profiles and stat-block layouts could travel in content collections once they have stable identities and dependency checks. A GM should be able to preview the changes and retain local edits before adopting a new version for a campaign.
