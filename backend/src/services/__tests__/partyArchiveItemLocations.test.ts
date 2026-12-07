import { randomUUID } from 'node:crypto';
import { checkArchiveItemLocations, partyArchive } from '../partyArchive';

const itemId = randomUUID();
const inventory = [{ itemId, name: 'Pewter dial', quantity: 1 }];
const actor = { id: randomUUID(), name: 'Cartographer', ownerSlot: 1, portrait: null,
  data: { characterName: 'Cartographer', inventory }, carried: [], tokens: [], magic: [] };
const party = { version: 1, actors: [actor] };
const ground = () => ({ items: new Set<string>(), sources: new Set<string>() });

it('requires distinct physical copies across sheets, ground equipment and loose treasures', () => {
  const parsed = partyArchive.parse(party);
  expect(() => checkArchiveItemLocations(parsed, [randomUUID()], ground())).not.toThrow();
  expect(() => checkArchiveItemLocations(parsed, [itemId], ground())).toThrow('more than one place');
  const floor = ground();
  floor.items.add(itemId);
  expect(() => checkArchiveItemLocations(parsed, [], floor)).toThrow('more than one place');
  expect(() => checkArchiveItemLocations(undefined, [itemId], floor)).toThrow('more than one place');
  expect(partyArchive.safeParse({ ...party, actors: [{ ...actor, data: { ...actor.data, inventory: [...inventory, ...inventory] } }] }).success).toBe(false);
});
