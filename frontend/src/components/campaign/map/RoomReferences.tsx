import Button from '@/components/ui/Button';
import type { MapLocation } from '@/types/mapLocations';
import { optionalStorage } from '@/utils/optionalStorage';

export const MAX_ROOM_REFERENCES = 4;

export function readRoomReferences(key: string) {
  try {
    const ids: unknown = JSON.parse(optionalStorage.getItem(key) ?? '[]');
    if (Array.isArray(ids)) {
      const valid = ids.filter((id): id is string => typeof id === 'string'
        && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id));
      return [...new Set(valid)].slice(0, MAX_ROOM_REFERENCES);
    }
  } catch { /* A damaged preference opens with the map clear. */ }
  return [];
}

export default function RoomReferences({ rooms, onOpen, onClose, editing }: {
  rooms: MapLocation[];
  onOpen: (room: MapLocation) => void;
  onClose: (id: string) => void;
  editing: boolean;
}) {
  if (!rooms.length) return null;
  return (
    <aside aria-label="Pinned keyed locations"
      className="pointer-events-none absolute bottom-2 right-2 z-20 flex max-h-[45%] max-w-[calc(100%-1rem)] flex-wrap justify-end gap-2 overflow-auto">
      {rooms.map(room => (
        <section key={room.id} aria-label={`Pinned location ${room.number}, ${room.title}`}
          className="glass-panel pointer-events-auto w-64 max-w-full resize overflow-auto bg-paper p-3 text-sm text-ink">
          <h3 className="font-semibold">{room.number}. {room.title}</h3>
          {room.details.readAloud && <p className="my-2 whitespace-pre-wrap">{room.details.readAloud}</p>}
          {room.details.description && <p className="my-2 whitespace-pre-wrap">{room.details.description}</p>}
          {(['hazards', 'traps', 'secrets', 'encounters', 'treasure', 'notes'] as const).map(field =>
            room.details[field] && <details key={field}>
              <summary className="cursor-pointer capitalize">{field}</summary>
              <p className="whitespace-pre-wrap">{room.details[field]}</p>
            </details>)}
          <div className="mt-2 flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="secondary" disabled={editing}
              onClick={() => onOpen(room)}>Edit location</Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => onClose(room.id)}>Unpin</Button>
          </div>
        </section>
      ))}
    </aside>
  );
}
