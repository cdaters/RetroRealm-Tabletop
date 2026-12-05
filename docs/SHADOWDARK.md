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

Choose **Manage Light Sources** on a token or **Manage light sources** in the **Lights** panel. The Torch, Lantern and Light spell presets use the existing scale-aware single radii and a one-hour fuel supply. The Light spell can be attached to its object token. You can set a custom duration for a table ruling.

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

### Equipment lights on the map

Open a linked token's menu and choose **Equipment lights**. Players can use a visible token they control during an active session, including a GM-owned character. The equipment list uses definitions approved for this campaign. Handwritten gear remains available for paper play. A GM can place and manage manual lights as before.

Lighting one torch separates a physical unit from its stack. It still takes up gear slots until dropped, transferred, extinguished or discarded after burning out. A lantern uses one oil flask. Covering it blocks emission as its clock continues. Dousing saves the remaining fuel for a later relight. Refuel when empty. **Empty and stow lantern** returns the lantern to ordinary inventory and forfeits remaining fuel. Refreshing or switching devices reads the same server clock.

The currently selected eligible character token shows its carried equipment lights. If none is selected, the map uses the first visible eligible character token. A dropped light shows a ground marker when the active token can see and reach it. Click, tap or right-click the marker to inspect its remaining fuel and pick it up. A lantern with exhausted fuel needs **Refuel with one flask**, then **Relight**. A burning lantern offers **Cover** or **Uncover**. Covering it lets fuel continue to burn.

Sources normally join the active shared clock. The GM can allow separate player clocks in this panel. A player can pick up or transfer within five feet on the same plane. A closed barrier or uncertain path needs a GM ruling. Dropping or handing over a light preserves its identity and deadline. Collect and stow or expend equipment before deleting a map. Drop a held light before unlinking, deleting or moving its token to another map. When a member leaves the campaign, carried sources on their sheets drop at their tokens and keep their deadlines. A GM can recover an orphaned light after its owning character is deleted by an account cascade.

Equipment bindings and action receipts belong to the live database. Campaign archives omit deployed light bindings. Character JSON carries inventory rows. A full restore of a running session requires the matching database and assets. For rollback, restore the pre-upgrade database and images together. The additive equipment migrations preserve prior sheets, maps and manual lights.

The casting workflow records spell checks. Spell duration, targets and the creation of magical Light still require the GM's ruling.

### Building a character or template

Choose **Characters → Create Character**, select a Shadowdark campaign or game system, then **Build a Shadowdark character**. **Character Templates → New Template** offers the same builder after you select Shadowdark. The original blank sheet remains available in both dialogs. Closing the builder discards the local draft.

Choose a starting level from 0 through 10. For higher levels, review the first-level sheet and then apply each subsequent level to the draft. Enter the individual physical dice in order or use the dice buttons. Guided level-one creation uses two six-sided dice times five gold and shows prices in copper. The standard random level-one path uses a crawling kit, one permitted weapon, eligible leather armor and five gold. At level zero, roll the item count and one equipment roll per item. Class abilities start at level one. Published table faces can pick identity fields when the appropriate pack is enabled. You can choose missing or situational details manually.

Review the proposed sheet. The Features tab holds ancestry abilities, class abilities and starting talents. Combat handles weapon mastery. Magic handles available casting profiles, spells and counters. Class, patron and boon effects that depend on a ruling can be recorded in the manual fields. Confirm creation or publication only after reviewing the sheet. Templates use the personal source profile and share their saved data with everyone on the instance. Using a template makes a new character with an independent inventory.

An optional pack `generation` array can describe starting options. Each row references one distinct definition in that pack. Supported fields include a random table range, spell table list and faces, prices in copper, number of units per purchase, starting kit and level-zero quantities, starting languages and permitted weapon or armor names. Unpriced goods require a ruling. Prices and starting tables can change in a newer pack without changing the underlying equipment definition. An existing pack without generation rows continues to work in the sheet editor. Source policy applies both when loading choices and when confirming a generated sheet.

## Choosing a play style

A paper-first group can use standalone tokens, the roller and GM-managed lights. Manual characters accept handwritten gear and physical dice. With administrator-approved sources, the same sheet can adopt individual records or use the builder. Core and Cursed Scroll sources can be enabled independently. Legacy packs without generation metadata still support browsing their existing definitions.

Conditional talents and patron boons can need a ruling. Adjudicate the target and duration of magical Light and any uncertain path on the map. Some creature variants, including variable-HP and multi-level entries, need custom stat blocks. Wider magic-item and treasure catalogs remain incomplete. RetroRealm Tabletop `v0.1.0-rc.2` includes reviewed advancement through level ten, the documented offline Shadowdarklings adapter, dedicated tabletop presentation and optional wall collision. Conditional progression still needs manual adjudication. Other external formats and regional illumination remain future work. A campaign archive omits deployed equipment-light records. Use full instance recovery to preserve their identities and deadlines.
