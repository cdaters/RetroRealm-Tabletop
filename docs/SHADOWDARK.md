# Play Shadowdark RPG

<img src="../assets/branding/d20-retrorealm-tabletop-logo-flame.webp" width="96" alt="" />

Build a character from level 0 through 10, roll physical or digital dice, and light a torch from your character’s inventory. Torches and lanterns burn in real time. A blank sheet supports manual play, and locally installed content packs supply choices for guided creation.


## Choosing character content

Characters and Character Templates use the same enabled catalog. The builder shows one ordinary label for each reviewed equivalent choice. Core is preferred when both Core and Quickstart ancestry definitions are eligible. Source details on the sheet retain the edition and revision. Existing sheets, exports and templates keep their exact recorded definitions. Distinct custom definitions or conflicting revisions stay selectable separately.

A registry operator can set `choiceGroups` in the manifest to replace the default equivalence groups. Each group is an ordered array of at least two objects containing `id` and `revision`. Put the preferred edition first. Use distinct IDs in the same category and review their rules before grouping them. The registry filters for the current campaign and sharing policy before applying the preference. Changed structured mechanics or conflicting supplied generation guidance keep choices separate. An absent generation table supplies no dice weights. When automatic rolls leave choices blank, select them by hand. The manual override also enables a patron for a character whose class does not require one.


Choose **Shadowdark RPG** when creating a campaign or character. Start with **Blank Character Sheet** or import a CozyVTT character JSON file.

From the dashboard, open **Character Templates**, choose **New Template**, select **Shadowdark RPG** and publish the blank sheet. Choose **Edit** on the template, fill in the native sheet, and use the sheet's **Save** button. A player clicks **Use** to get a separate character in their own library. Changes to that character leave the template intact. The library is visible to everyone on the instance. A template drops the player's name and only uses a global asset for its portrait. To publish a native character export, use **Import** on the templates page and review the sheet before publishing. See [Character Templates](USER_GUIDE.md#character-templates).

The portrait header and summary keep HP, AC, level, XP and used gear in view. Use **Overview** for identity and the six ability scores and modifiers. Open **Combat** to record HP, armor, shield, luck and weapon notes. Combat notes are manual. Use **Inventory** for quantities and total slots, **Features** for ancestry abilities, class abilities, talents and acquired features, and **Notes** for longer text. **Magic** is always editable and appears on the viewer when the character has casting records or references. Choose a casting ability and enter any bonus manually. Spell checks use DC 10 plus the tier. Mark lost spells as appropriate at the table.

The XP summary shows the printed threshold for levels 1–10. Level 0 advances after surviving the first adventure. In Overview, a matching recorded class, alignment and level can suggest a title. Choose **Use class title** to apply it. Editing alignment, class or level preserves the current title. An eligible recorded class can suggest a positive Constitution adjustment in Inventory. Applying that value replaces the whole capacity adjustment. In Combat, review AC from equipped inventory to see the base, Dexterity contribution and shield. Choose **Use calculated AC** to replace the recorded value. Include talent, magic or custom bonuses manually. Zero-quantity gear is ignored and ambiguous equipped armor requires a ruling.

The sheet keeps optional fields blank, including on a level 0 character. Open **Portrait and header color** to browse eligible images, clear a portrait or upload a file on Save. Existing templates use the template portrait workflow and share globally eligible images. When editing a feature, expand **Details** and use **Move feature** to move its original name and notes to another group. Move an existing record only when you choose to, and keep its recorded effects manual.

Gear capacity uses the higher of 10 and Strength, plus the optional capacity adjustment. **Total slots** applies to the entire row, including 0 for free items. A blank total uses the linked catalog rule, or the quantity for a handwritten row. The first 100 carried coins are free. Every additional group of up to 100 coins takes one slot, counting all denominations together (core rules, p. 35).

In a Shadowdark campaign, create custom creatures with their level, alignment, movement, printed ability modifiers, HP, AC, traits, and actions. Use the table’s seating order to resolve turns after the initial Dexterity checks. The GM can enter the resulting order manually in the tracker.

Existing CozyVTT systems each ship with a blank preset and one example character. The shared creature library offers custom creatures and an administrator-run 5E SRD import. CozyVTT has no shipped system-specific starter campaigns. This fork supplies a blank preset and custom creature tools for Shadowdark RPG.

## Offline content registry

The offline registry uses the same validated manifest format for private operator files and GUI-managed installations. The administrator can start with an empty library or an existing operator file. A campaign profile names enabled sources by campaign UUID. Use `personal` for an unassigned character or a shared template. Choose the intended profile when preparing a draft. Native imports may carry saved selections from any instance, including selections from outside the current profile.

From the repository root, build the backend and run the tool against the two [fictional workshop packs](../Examples/ShadowdarkRegistry/manifest.json) and their [sample character export](../Examples/ShadowdarkRegistry/sheet.json).

```sh
npm --prefix backend run build
node backend/dist/scripts/shadowdark-content.js validate Examples/ShadowdarkRegistry/manifest.json
node backend/dist/scripts/shadowdark-content.js list Examples/ShadowdarkRegistry/manifest.json personal
node backend/dist/scripts/shadowdark-content.js select Examples/ShadowdarkRegistry/manifest.json personal Examples/ShadowdarkRegistry/sheet.json glass-marsh:ancestry:reedkin salt-studio:equipment:prism > /tmp/workshop-selected.json
node backend/dist/scripts/shadowdark-content.js status Examples/ShadowdarkRegistry/manifest.json personal /tmp/workshop-selected.json
```

Write the result to a separate file from the input. Import that result in **Characters** or **Character Templates**. Sheets and templates preserve the selections when edited or copied. The current editors display their normal manual fields. Use `status` on an export to inspect its selected definitions and see whether each is available, disabled or missing. Removing a source affects future choices only. The template follows the instance's existing publication rules, so review what its snapshots disclose before publishing.

To register a local pack, copy the example manifest outside the checkout, add a pack to `packs`, and add its ID to the desired `personal` or `campaigns` list. Validate the complete candidate before replacing the working file. For an atomic replacement, rename the validated candidate over the working file within the same directory. The tool reads but never writes the manifest. Keep private manifests and their backups with the operator's other private files. The synthetic workshop packs are examples and no install loads them by default.

- Schema version 1 uses lowercase identifiers like `studio:equipment:wide-prism`. Pack versions and definition revisions are positive integers. Bump the pack version for an update, and bump each changed definition's revision. One installed version per pack and one definition per ID are accepted. Declare cross-pack dependencies with their minimum versions. Optional dependencies may be absent if no stored definition refers to them. Required dependencies and referenced definitions must be enabled for a new selection. A pack's absence may leave an enabled profile entry marked missing.
- The first supported definitions cover ancestry, class, casting profile, resource and equipment. Classes can name independent casting profiles and resources. Equipment can declare a slot value and a capability such as `light-source`. A custom derivative uses its own ID and complete values, with `derivedFrom` for provenance. A derivative inherits no values implicitly.
- Only documented keys are accepted. Each file is limited to 2 MiB and a manifest to 32 packs of up to 1,024 definitions each. Dependencies and references must resolve in the candidate graph, match the required categories and be acyclic. Script keys and unsupported effects are refused. The whole candidate must pass before the tool can list or select anything.
- A sheet stores up to 32 snapshots. Each records provenance, pack version, definition ID, revision, display name and that definition's small structured record. Referenced definitions are not copied automatically. The CLI reports a different revision or a conflicting record with the same revision. A newer pack never rewrites a saved selection.
- Manual HP, AC, capacity adjustments, inventory and other sheet values remain authoritative. The owner may explicitly link individual inventory rows to equipment. Existing free-form values retain their meaning. The registry performs no recalculation, inventory conversion, fuel changes or timer actions. Imported snapshots are user data, not authority for gameplay actions.

The library also accepts backgrounds, alignments, deities, languages, patrons, tiered spells and GM creature records. Class definitions may carry hit dice, permissions, descriptive features, talent results, titles and spells known by level. These tables are descriptive. Define supported stacking, choices, situational rulings and resource changes alongside tested rules functions. New categories can reuse the Content Library, source settings and field selectors. Do not infer capabilities from a class or item name.

### Installing and sharing packs

Open **Admin → Shadowdark** and choose **Preview a local pack**. Supply a JSON file containing one pack object, including schema version, pack ID, version, attribution and definitions. The example manifest above contains two such objects under `packs`. The chooser accepts files up to 900 KiB and the combined catalog has a 2 MiB limit.

Review the pack name, definition count, categories, dependencies and version. Confirm installation or update. Install required dependencies first. An update must advance its pack version, retain previous definition IDs and advance each changed definition’s revision. A duplicate, invalid dependency graph or stale preview produces an error. Reload the library and preview again after another editor saves.

New packs start private. To make a source selectable, check **Allow browser sharing**, optionally enable it for personal characters and templates, then choose **Confirm source settings**. In a Shadowdark campaign the GM can open **Campaign Settings → General**, choose from approved sources and confirm the selection. Enable required dependencies in the same profile. Removing sharing hides the source from browser searches across the instance. Restoring sharing re-enables any retained campaign selections. Review campaign usage before changing this policy.

The first confirmed administrator change copies the current catalog into a private database table. Later reads and writes use that table, including after a restart. Existing database backups then include the packs and policies and require private storage. Keep the original pack files for reinstallation and CLI use. For rollback restore the pre-change instance backup to an isolated database and verify the matching application version and operator file. Older application revisions read their operator file and cannot see GUI changes.

### Browser content selection

Use the search beside an identity field, **Browse equipment** in Inventory, **Browse patron** in Features, or the spell, casting and resource searches in Magic. Selecting a new spell records its name and printed tier. Source details include the edition and printed page when supplied. Type a name or source to narrow results. The alignment field suggests Lawful, Neutral and Chaotic and accepts other recorded values. All manual fields remain available with an empty library. Search results show their source and revision. Selecting ancestry or class fills that name. In Inventory, review a catalog item, then choose **Add a new stack** or link an existing row. Linking keeps the old name, quantity, notes and whole-row slot override. The preview shows the resulting slot totals. You can explicitly replace the override or cancel the selection. Expand **Item details** to see the saved source and revision, read its properties or mark the item equipped. A carried item uses the same space while equipped.

Equipment definitions can supply `unitsPerSlot`, `slots`, a display `unit`, and the first-backpack exception. The allowance uses the printed Core gear table (pp. 35–37). Split stacks of the same definition and revision share bundle space. A whole-row override counts separately. The first 100 coins share a free allowance across denominations. Use the capacity adjustment for class benefits or GM rulings. Handwritten rows continue to use quantity when their total is blank. Set a total of zero for free gear.

A structured row has a UUID scoped to its sheet and a portable equipment snapshot. Character copies have independent inventory. Saving structured data requires the sheet version so a second editor can reload after a conflict. An imported copy of a torch or flask records its description, quantity and equipment state. Runtime timers and fuel are managed separately. Casting profiles and resources are recorded references. Selection leaves manual statistics, skill checks, gear adjustments and spell fields authoritative. The only way to replace a saved reference is to explicitly choose a new revision or remove the reference.

An operator may set the backend's `SHADOWDARK_CONTENT_MANIFEST` to a private file path readable by the server. Mount the containing directory read-only when running in Docker. Until the first confirmed GUI change, replace the manifest atomically to update the catalog. Add a `browserShareable` array of explicitly safe pack IDs at the manifest root. Only definitions admitted by that allowlist and the saved character's campaign profile are eligible. A missing campaign profile offers no choices. Personal characters and shared Character Templates use the personal profile. Operators should enable only definitions they are comfortable with players storing and sharing. A locally known private source cannot be added to a shared template. Historical published snapshots and imported references from unknown sources can still be read and copied. Keep private pack IDs reserved in an existing profile if the corresponding file is removed while exported snapshots may still exist.

Browser requests identify an existing character or template. Only an authorized editor can discover content. A controller can roll eligible checks without gaining either access to the editor or its catalog. The file path and private catalog are server-only. The server rechecks a chosen definition and its revision when saving. Saved snapshots stay readable if a source is disabled, unavailable or updated.

### Creature packs

A pack can supply up to 1,024 character definitions and 512 GM-only creature definitions. Each creature uses a stable `pack:creature:name` identifier and revision, level, HP, AC, alignment, movement, printed attack line and six printed modifiers. Traits, languages, senses and printed page are optional. Creature entries are excluded from character and template search.

Enable the source in Campaign Settings. In the campaign’s **Creature Library**, open **Import Shadowdark creatures** and choose a source. The GM imports missing creatures into that campaign. Repeating an import keeps existing records, including previously imported revisions. Duplicate a source creature to change its stats or portrait. To adopt a revised original, remove its campaign library entry and import that source again. Placed tokens retain their own stats. Filters support source, game system and Shadowdark creature level. Ordinary printed attack and damage expressions are available through the native NPC rolls. The full printed attack line stays in Notes for attack counts, choices and situational effects.

Install owner-maintained source files locally. Keep purchased text, privately populated packs and exported character snapshots that contain them in private storage. Base software and synthetic pack examples can be maintained separately.

## Map lighting

Open **Lights → Place**. **Torch** and **Light spell** illuminate Near, about 30 feet. **Lantern** illuminates Double Near, about 60 feet. The panel divides those distances by the map's feet per square. At 5 feet per square the radii are 6 and 12 squares. At 10 feet per square they are 3 and 6. The map editor currently accepts whole feet per square.

The *Light* spell is cast at Close on an object you touch. The object illuminates Near. Torch, lantern oil and *Light* normally last one real-time hour. A lantern uses one flask per hour. Use the **Enabled** switch for manually tracked lights, or add a managed timer. See the core rules, pp. 34, 64, 84–85.

Choose **Custom**, enter a radius in squares, then press **Enter** or **Apply**. Set the color in the same panel. A selected light with two different radii keeps both until you choose **Convert to single radius**. Conversion keeps the current outer dim reach and makes it bright. Its position, color and on/off setting stay in place. Changing the map scale changes future preset calculations and the distance labels. Placed lights retain their grid radii.

### Real-time light clocks

Choose **Manage Lights** on a token or **Manage Lights** in the **Lights** panel. The Torch, Lantern and Light spell presets use the existing scale-aware single radii and a one-hour fuel supply. The Light spell can be attached to its object token. You can set a custom duration for a table ruling.

- **Use shared clock** follows the existing campaign-wide clock. When there is no active shared clock, the first source starts one. A joining source uses only the group's remaining time, and needs enough fuel to cover it.
- **Douse timed lights and start fresh** puts out existing timed sources in the campaign, including independent ones, and starts a new shared clock with the fresh supply. Existing untimed map lights are unaffected.
- **Independent clock** lets the GM run a source on its own fuel. The core rules p. 84 offer the first two options and allow the GM to rule differently.

Combat consumes real time. Running clocks also count through site downtime and breaks. Pause is an explicit GM convenience. The Torch and Light spell presets treat a doused supply as spent. The Lantern preset preserves unused oil when doused. **Cover** allows a shuttered lantern to stop illuminating while consuming oil. These fuel and shutter choices are CozyVTT policies the GM can apply to their table. [Shadowdark RPG Rules FAQ](https://www.thearcanelibrary.com/blogs/shadowdark-blog/shadowdark-rules-faq)

Use **Create Custom** for a blank creature. To adapt a library creature, open its details and choose **Duplicate as custom**, then edit the independent copy. Shadowdark creature ability fields take signed modifiers. If the stat block says STR +2, enter 2. A value of 12 produces a +12 modifier. Unusual modifiers remain available for GM-created creatures.

## Portraits and player checks

In edit mode, click the portrait or **Edit portrait** in the sheet header. Upload an image to preview it immediately or choose **Remove portrait** to clear it. **Save** applies the change. **Browse Assets** selects an existing token picture, or choose an image file to upload when you save. A different per-token portrait stays on its token. Templates keep their own portrait workflow.

A Player controlling a visible, character-linked token on the current map can open the campaign sheet and roll its six ability checks, including advantage and disadvantage. The server reads the saved score when rolling. The log shows the roller and the ability. The sheet remains read-only for a controller who does not own it. Spell checks, HP changes, sheet edits, inventory and light management retain their existing permissions. The GM can link an existing player token through **Edit Token → Linked character sheet**.

## Upgrade and rollback

The migration adds `SHADOWDARK` to the PostgreSQL `GameSystem` enum. Existing rows retain their values. Before upgrading, take a PostgreSQL backup, copy uploaded assets and deployment configuration, and retain the original app images or exact source revision.

Rehearse the upgrade on a disposable PostgreSQL database restored from a backup. Verify migration status, existing character data, and the character creation and editing flows before deploying.

For a full rollback, export any new work you want to keep, stop the app writers, and restore the pre-upgrade snapshot to a fresh database with the backup’s uploaded assets and original app images. Check app health and test with an existing character before reopening the instance. The old application does not understand Shadowdark rows. PostgreSQL does not provide a direct enum-value removal command.

The portable lighting migration adds the clock and creation receipt relations. It leaves the previous map records intact. To roll back after using managed sources, take a current backup for future recovery, then restore a verified pre-M3 snapshot with the M2 images and assets. Existing M2 code interprets light entries as ordinary fixed emitters, so rolling back code alone onto a database with managed entries is unsafe.

See [game-content notices](../GAME_CONTENT_NOTICES.md) for attribution.

### Character advancement and equipment rolls

In **Features**, select the individual source abilities you want to record. A talent roll uses the class's recorded 2d6 table. Record both dice and any choice or GM ruling. For an existing handwritten talent, select its row to retain its name and notes. Core grants a talent at levels 1, 3, 5, 7 and 9. An ancestry can provide an extra level-one roll. Duplicate restrictions are source-specific. An eligible two-point ability increase offers an explicit checkbox. Leave it clear if the score already includes the increase. A recorded increase includes the previous and resulting scores. Removing a historical talent leaves manual scores alone.

**Combat → Hit point rolls and advancement** records the dice, the value before the level, the Constitution modifier, the starting ancestry bonus and the calculated maximum. At level zero use Constitution modifier with a minimum of one, then the starting ancestry bonus. At level one use the class die plus Constitution with the same minimum and starting bonus. Later levels add the class die to the previous level's maximum. An ancestry with hit-die advantage requires two dice and uses the higher. Confirm to replace maximum HP. The current HP field remains independently editable. Re-entering a roll for a level replaces its calculation record.

Equip a source-backed weapon in Inventory to see its Combat profile. Select attack mode, optional ability and versatile damage where the source supports them. An eligible character can select a weapon type for mastery. The bonus is one plus half the level rounded down for both attack and damage. Ability modifiers apply to attacks. Source-backed ancestry and recorded attack talents contribute where applicable. The roll breakdown and damage expression remain available for paper dice. Authorized sheet rolls use the native dice controls. Spell checks use the recorded ability and bonus, with DC equal to ten plus tier. The editor can explicitly apply a matching class casting profile and feature bonus. Spell loss, mishaps, penance and recovery remain table decisions.

For a class with a daily resource, select its resource source in Magic, then choose **Track**. Spend uses individually and restore them explicitly. A GM adjustment to the maximum can represent additional uses. Printed requirements, targets, damage riders, spell effects and narrative talents remain available for manual adjudication. Character or template JSON includes recorded advances and counters. A historical note or imported calculation grants no token-control or light-management permission.

<a id="equipment-lights-on-the-map"></a>

### Carried Light on the map

Open a linked token's menu and choose **Carried Light → Carry Light** to select supplies. Choose **Inspect carried and dropped lights** to see remaining fuel and manage a deployed light. Players can use a visible token they control during an active session, including a GM-owned character. The equipment list uses definitions approved for this campaign. Handwritten gear remains available for paper play. A GM can place and manage manual lights as before.

Lighting one torch separates a physical unit from its stack. It still takes up gear slots until dropped, transferred, extinguished or discarded after burning out. A lantern uses one oil flask. Covering it blocks emission as its clock continues. Dousing saves the remaining fuel for a later relight. Refuel when empty. **Empty and stow lantern** returns the lantern to ordinary inventory and forfeits remaining fuel. Refreshing or switching devices reads the same server clock.

The currently selected eligible character token shows its carried equipment lights. If none is selected, the map uses the first visible eligible character token. A dropped light shows a ground marker when the active token can see and reach it. Click, tap or right-click the marker to inspect its remaining fuel and pick it up. A lantern with exhausted fuel needs **Refuel with one flask**, then **Relight**. A burning lantern offers **Cover** or **Uncover**. Covering it lets fuel continue to burn.

Sources normally join the active shared clock. The GM can allow separate player clocks in this panel. A player can pick up or transfer within five feet on the same plane. A closed barrier or uncertain path needs a GM ruling. Dropping or handing over a light preserves its identity and deadline. Collect and stow or expend equipment before deleting a map. Drop a held light before unlinking, deleting or moving its token to another map. When a member leaves the campaign, carried sources on their sheets drop at their tokens and keep their deadlines. A GM can recover an orphaned light after its owning character is deleted by an account cascade.

Equipment bindings and action receipts belong to the live database. Select **Include dropped equipment lights** for floor equipment, or include private party sheets and equipment for held items and ownership review. Portable real-time clocks retain their remaining fuel and start paused. Character JSON carries inventory rows. A full restore of a running session requires the matching database and assets. For rollback, restore the pre-upgrade database and images together. The additive equipment migrations preserve prior sheets, maps and manual lights.

The casting workflow records spell checks. Spell duration, targets and the creation of magical Light still require the GM's ruling.

### Building a character or template

Choose **Characters → Create Character**, select a Shadowdark campaign or game system, then **Build a Shadowdark character**. **Character Templates → New Template** offers the same builder after you select Shadowdark. The original blank sheet remains available in both dialogs. Closing the builder discards the local draft.

Choose a starting level from 0 through 10. For higher levels, review the first-level sheet and then apply each subsequent level to the draft. Enter the individual physical dice in order or use the dice buttons. Guided level-one creation uses two six-sided dice times five gold and shows prices in copper. The standard random level-one path uses a crawling kit, one permitted weapon, eligible leather armor and five gold. At level zero, roll the item count and one equipment roll per item. Class abilities start at level one. Published table faces can pick identity fields when the appropriate pack is enabled. You can choose missing or situational details manually.

Review the proposed sheet. The Features tab holds ancestry abilities, class abilities and starting talents. Combat handles weapon mastery. Magic handles available casting profiles, spells and counters. Class, patron and boon effects that depend on a ruling can be recorded in the manual fields. Confirm creation or publication only after reviewing the sheet. Templates use the personal source profile and share their saved data with everyone on the instance. Using a template makes a new character with an independent inventory.

An optional pack `generation` array can describe starting options. Each row references one distinct definition in that pack. Supported fields include a random table range, spell table list and faces, prices in copper, number of units per purchase, starting kit and level-zero quantities, starting languages and permitted weapon or armor names. Unpriced goods require a ruling. Prices and starting tables can change in a newer pack without changing the underlying equipment definition. An existing pack without generation rows continues to work in the sheet editor. Source policy applies both when loading choices and when confirming a generated sheet.

## Choosing a play style

A paper-first group can use standalone tokens, the roller and GM-managed lights. Manual characters accept handwritten gear and physical dice. With administrator-approved sources, the same sheet can adopt individual records or use the builder. Core and Cursed Scroll sources can be enabled independently. Legacy packs without generation metadata still support browsing their existing definitions.

Conditional talents and patron boons can need a ruling. Adjudicate the target and duration of magical Light and any uncertain path on the map. The Creature Library can hold a separate stat block for each fixed variant. For a creature with independently damageable parts, prepare an encounter group with a token for each part. Wider magic-item and treasure catalogs remain incomplete. RetroRealm Tabletop `v0.1.0-rc.2` includes reviewed advancement through level ten, the documented offline Shadowdarklings adapter, dedicated tabletop presentation and optional wall collision. Conditional progression still needs manual adjudication. Regional illumination and personal sight are available in the private 0.2 candidate. Additional external character formats remain on the roadmap. On campaign export, select **Include dropped equipment lights** to take ordinary lanterns and torches lying on maps. The restored copy has its own equipment and clocks. Full instance recovery also preserves held equipment, magical awards and running real-time deadlines.

## Ask the SoloDark Oracle

In a Shadowdark campaign, open **Campaign Info → Solo workspace** and choose **Enable SoloDark tools**. The campaign GM can turn the workspace off again. Enabling it opens the Oracle. The campaign keeps its usual initiative, fuel and luck rules until you choose an optional rule.

Ask a positive yes-or-no question about the situation. Choose how likely a yes answer is. Roll digitally or enter the faces of your physical d20s. The result shows the face kept, any turnabout and whether the result is extreme. On a twist, interpret the change yourself or draw inspiration from a random table. Oracle answers stay inside the workspace and never enter the dice log or campaign chat.

For the original procedure, see [SoloDark by The Arcane Library](https://www.thearcanelibrary.com/products/solodark-solo-rules-for-shadowdark-rpg-pdf), printed pages 9–10.

### Prompts and private notes

Use **Choose prompt tables** to select a verb table and a noun table. Create them in [Random tables](GM_GUIDE.md#random-tables) or import your own table file. Try the original [workshop prompts](../Examples/RandomTables/solo-prompts.json) as a starting point. Draw each half separately with digital or physical dice. Interpret the pair in the context of your scene.

Use **Save answer to private notes** or **Save prompt to private notes** to keep a result. Your copy includes the rolls and leaves space for your interpretation. You can reopen it in **Notes**, add the location or game time, and keep decisions and discoveries in the same note. The note has its own creation and edit times. The campaign does not record rolls automatically.


Use **New journal entry** in the solo workspace to record a place, game time and what happened. It saves a private Markdown note. Open **Notes** to edit an entry, search note titles, or download a note as Markdown. If Notes was already open, refresh its list to see new entries.

### Run group initiative

Enable the SoloDark workspace, add a crawler and an opponent to initiative, and choose **Group initiative**. The tracker uses player tokens for the party and NPC tokens for the opposition. Pick one representative from each side. Enter each representative’s initiative modifier and optionally the face of a physical d20. Leave a face blank to roll that die digitally. The higher total goes first. The party goes first on a tie unless the GM chooses another order.

Choose the order of actions within each group at the table. **Next group** ends a group’s turn. Under **Chaos Mode**, use **Roll next round** after both groups have acted. Choose new representatives if needed, then enter or roll both checks for the next round. The tracker rejects a repeat of an already completed group turn. A dedicated display can show the current group and round when it can see a combatant in that group.

This uses official SoloDark V1 group and Chaos initiative (printed page 1). Ordinary initiative remains available with real-time fuel. SoloDark Expanded is an unofficial playtest companion. Its optional procedures can be run with the Oracle, custom tables and journal while their outcomes remain yours to interpret.

### Use round-based lights

In the **Solo workspace**, turn on **Use ten-round fuel** before deploying timed lights. Torch and lantern fuel lasts ten completed rounds in this mode. For a campaign already using timed sources, remove those sources before switching so each clock keeps its original unit. Keep this setting off to use standard Shadowdark real-time fuel.

Choose **Complete exploration round** after everyone finishes their exploration actions. During group initiative or Chaos Mode, advance initiative as usual. Both sides must finish their turns before any fuel is spent. A shared clock spends one round for all of its linked sources. Each independent clock spends one round of its own fuel. Covering a burning lantern hides its light while the fuel keeps burning. Pausing a managed clock stops its fuel use until you resume it.

If the server restarts during an encounter, reopen the **Solo workspace** and choose **Recover round clock**. This ends the interrupted encounter and keeps the last saved fuel. Re-create the encounter in initiative if you want to continue combat. A campaign archive saves the completed round count and remaining rounds on GM-managed lights. Include tokens to keep any lights attached to them. In the imported campaign, a lit torch spends its next round when you advance the clock. A paused clock stays paused. Select **Include dropped equipment lights** to carry ordinary floor lanterns and torches with their remaining rounds. A restored real-time clock starts paused. Resume it when play begins. Include private party sheets and equipment to transfer held equipment, inventory oil and magical awards. Review destination owners during import. Whole-instance recovery retains the original ownership and clock identities.

### Track solo party luck

Under **Solo workspace → Solo party and luck**, choose the campaign characters you control. Mark newly created characters that should begin with luck, then enable the shared party pool. Your party can hold one token per PC. Use **Gameplay roll** to roll digitally or enter physical dice in expression order. A kept natural 20 adds a token when there is room in the pool.

Choose **Spend luck to reroll** for the most recent recorded gameplay roll. Enter fresh physical dice when using that mode. The new total replaces the earlier one. Oracle rolls, talent rolls and character creation stay in their own tools. The party list links to each character sheet. Manual corrections require a reason and appear in the private luck history.

### Explore and keep a journal

Choose a verb table and noun table, then select **Generate prompt** to draw both at once. Use each table’s **Enter physical dice** button when rolling by hand.

In **Exploration tools**, choose a procedure and one of your campaign’s tables. Roll digitally or enter physical dice. Read the result, decide what it means, and save it with your location and notes. A Decider can use a table you have prepared. The repository includes [original Emberwheel exploration tables](../Examples/RandomTables/solo-exploration.json) you can add from **Random tables**. The tools record your interpretation without revealing hidden map information.

Choose **Start game time** when you want to track travel or other elapsed time. Advance the number of minutes you played through. Fuel spends its own completed rounds. Once started, game time is included in new exploration entries.

The **Journal timeline** shows your solo entries in creation order. Select an entry to read it or download its Markdown. Existing entries remain in your private Notes.

### Run variants and multipart creatures

Choose the variant you intend to place in the Creature Library. A prepared encounter can use different variants in the same formation. For a creature whose parts have independent HP, use one NPC token template or creature entry per kind of part. Set the quantity in **Encounters**, check the footprints, then place the group. Damage, conditions and visibility belong to each placed token. Use the initiative tracker to represent the creature’s turn at the table. The GM handles changes such as a destroyed part returning.

Private creature packs appear after the operator installs them and enables the source for the campaign. Import a campaign’s permitted pack from the Creature Library. A private random-table document uses **Random tables → Add tables from a file**. Each file is additive, and table IDs must be unique within the campaign. After rolling, use the result in **Treasure parcels** or select a prepared encounter by name. The returned text may also describe a situation for the GM to adjudicate.


### Identify, use or give away an awarded magic item

In **Treasure parcels**, enter an item's visible name and description. Choose **Magic item** and **Track each awarded copy**. Enter its identified name and GM-only properties. Set charges only when the individual item calls for them. For a single-use item, choose **Consume on activation**. The Core rules require the user to consume the entire item for its effect (printed p. 283). Use the item's own procedure for spell checks, effects, curses and recovery.

After confirming the award, open **Manage awarded magic items** and choose the holder. The short identifier distinguishes two copies of the same item. **Reveal name and properties on the sheet** shares that copy's details with the sheet's usual readers. Equipping, using a charge, consuming, recharging or transferring an item requires a separate confirmation. Complete the listed recharge procedure at the table before restoring its charges. The GM adjudicates effects.

To leave an item behind, select **Leave in a keyed room** and confirm the room. For pickup, choose the new holder, search the room, select the physical copy and confirm. **Removed rooms** lists items whose keyed room was deleted. Only the GM sees this room inventory. Picking up preserves identification and spent charges.

Giving an item to another character carries its remaining uses and identification with it and leaves it unequipped. A character-sheet export or copy carries the visible inventory description. The GM's private properties and remaining uses live in the campaign database. For a transfer to another GM, export a native campaign archive with private party sheets and equipment, then review each sheet’s destination owner. An instance backup also preserves the records. For a paper-only find, leave tracking off.

### Prepare a magic item from a content pack

When editing a **Magic item** in a treasure parcel, choose **Browse magic items**. Search by the known name, appearance or source. Review the item's visible description, private properties and attribution, then choose **Use this definition**. Edit the prepared copy to suit your table. Its source must still be enabled at award time. **Use as custom item** detaches the prepared copy from its source.

An operator can supply GM-only definitions in a pack’s optional `magicItems` list. Each entry has a `pack:magic-item:name` identifier, revision, appearance, description, properties and tracking policy. The policy defines the identified name, equipment requirement, consumable behavior, optional charge maximum and recharge procedure. An enabled definition is available in the GM parcel editor. Character and template searches contain only character-facing definitions. A confirmed award retains its source, revision, attribution and printed page in the GM’s item record.

### Equipped armor adjustments

In **Treasure parcels**, a GM preparing a tracked magic item can set **AC adjustment while equipped**. Enter the reviewed adjustment to the character’s usual AC, from −3 to +3. If the item must first be identified, select that option. For effects with other conditions, choose **Manual or none** and use the item’s instructions at the table.

Open the saved character sheet to see effective AC in the summary and Combat tab. Its breakdown gives the sheet value and the adjustment. The editor retains the base AC. Keep ordinary armor, shields and GM adjustments in that base, and enter each magic adjustment only once. Multiple eligible adjustments prompt a GM ruling. Removing, dropping, consuming or transferring an item ends its contribution. A new holder can equip it on their own sheet. Charge use follows the item’s separate activation procedure.

### Mount cargo and animal companions

Create a separate Shadowdark sheet for the animal and open **Inventory** in its editor. Set **Inventory belongs to** to **Mount** or **Companion**. Record its handler, supplies and equipment there. The header identifies the animal and handler. The summary shows carried cargo separately from slots occupied by a rider. Use the rider’s sheet for what the rider carries. The animal keeps its own HP, owner, inventory identities and equipment lights. A GM can give it a tracked item using **Manage awarded magic items**.

Enter the animal’s cargo allowance or opt into **Red Sands mount rules** on a mount. Enter the printed Strength modifier. **Carrying a rider** reserves ten slots for the rider and their carried gear. **Pulling a wagon** adds fifteen slots, removes the rider allowance and uses half movement. Record the free first saddle with a zero-slot override. See Cursed Scroll 2, pp. 28–29, for riding, push, morale and supplies. Movement and those checks are adjudicated at the table.

A **Companion** can independently use the optional PC dying procedure from SoloDark Expanded release 3, section 14A. Record training, injury and other procedures on its sheet. Animals remain outside the SoloDark PC luck pool. Use the ordinary campaign roster and linked tokens for the rider and animal. Position them with the usual map tools. Where a token should contribute no sight, clear **Use this token for vision** in its token settings. The GM moves the rider and mount separately.

### Using an awarded magic weapon

Equip the physical item, open the saved sheet and choose **Combat**. Use **Attack** or **Damage** on the weapon you are using. For physical dice, read the expression on that same row. If two equipped weapons have the same name, their short inventory IDs distinguish them. The printed ordinary enhancement applies to both rolls for that copy (Shadowdark RPG, p. 282).

A tracked item can set a single ability score to 18 while worn. Open the saved sheet to see the effective score and the recorded value. Use the displayed +4 for physical checks. Digital ability checks, weapon attack rolls and spellcasting checks use the effective ability where applicable. Strength changes the ordinary gear-slot allowance. Recorded HP, manually entered AC and advancement stay on the sheet. Removing or transferring the last qualifying copy restores the recorded score. Identification is required only when the definition specifies it. The GM’s item descriptions remain in the item manager.

The GM selects the reviewed magic item from **Treasure parcels → Browse magic items**. Enable both its source and the pack containing the matching ordinary weapon profile before awarding it. The campaign records both revisions when it grants the item. Transfers and pickups retain the physical copy and its remaining charges. Equip it again on the receiving sheet. Keep wearer restrictions, sets and situational effects under GM adjudication unless the selected definition explicitly implements them.

On the Combat tab, **Equipped weapons** shows the attack and damage for each physical weapon. **Equipped armor and shields** lists identified or visible inventory names. **Manual combat record** is for the armor, shield and weapon notes entered by the player. The saved sheet also shows each applicable while-worn score alongside its recorded score.
