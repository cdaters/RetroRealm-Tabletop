import { useEffect, useRef, useState } from 'react';
import { Monitor } from 'lucide-react';
import Modal from '@/components/ui/Modal';
import Button from '@/components/ui/Button';
import { api } from '@/services/api';
import type { TabletopCamera } from '@/types/tabletop';

interface Props {
  campaignId: string;
  mapId: string;
  x: number;
  y: number;
  zoom: number;
  selected?: { x: number; y: number };
}

export default function TabletopControls({ campaignId, mapId, x, y, zoom, selected }: Props) {
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState('');
  const [message, setMessage] = useState('');
  const [following, setFollowing] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    if (!following) return;
    let active = true;
    const id = setTimeout(() => {
      pending.current = pending.current
        .then(async () => {
          if (active) await api.setTabletopCamera(campaignId, { mapId, x, y, zoom, follow: false });
        })
        .catch(() => {
          if (active) {
            setFollowing(false);
            setMessage('Pair a display and switch to the current campaign map.');
          }
        });
    }, 250);
    return () => {
      active = false;
      clearTimeout(id);
    };
  }, [campaignId, mapId, x, y, zoom, following]);

  async function present(camera: Partial<TabletopCamera>) {
    setFollowing(false);
    try {
      await pending.current;
      await api.setTabletopCamera(campaignId, { mapId, x, y, zoom, follow: false, ...camera });
      setMessage('Display view updated.');
    } catch {
      setMessage('Pair a display and switch to the current campaign map.');
    }
  }
  async function pairing(revoke: boolean) {
    setBusy(true);
    setFollowing(false);
    try {
      if (revoke) {
        await api.revokeTabletop(campaignId);
        setLink('');
        setMessage('Display access revoked.');
      } else {
        const key = await api.pairTabletop(campaignId);
        setLink(window.location.origin + '/tabletop/' + campaignId + '#' + key);
        setMessage('Open this private link on the tabletop computer. A new link replaces the previous one.');
      }
    } catch {
      setMessage('Unable to change display access.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="pointer-events-auto">
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)} aria-label="Tabletop display">
        <Monitor size={16} />
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Tabletop display" icon={Monitor}>
        <div className="space-y-3">
          <p>Pair a read-only screen with this campaign. Anyone holding the link can see the party view.</p>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => void pairing(false)}>
              Create replacement display link
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => void pairing(true)}>
              Revoke display access
            </Button>
          </div>
          {link && (
            <label className="block">
              Private display link
              <input className="input-cozy w-full" readOnly value={link} onFocus={(e) => e.target.select()} />
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => void present({})}>
              Present my view
            </Button>
            <Button variant="secondary" onClick={() => void present({ x: 0.5, y: 0.5, zoom: 1 })}>
              Fit map
            </Button>
            <Button variant="secondary" onClick={() => void present({ follow: true })}>
              Follow party
            </Button>
            {selected && (
              <Button variant="secondary" onClick={() => void present(selected)}>
                Center on selection
              </Button>
            )}
          </div>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={following} onChange={(e) => setFollowing(e.target.checked)} />{' '}
            Follow my pan and zoom
          </label>
          <p role="status">{message}</p>
        </div>
      </Modal>
    </div>
  );
}
