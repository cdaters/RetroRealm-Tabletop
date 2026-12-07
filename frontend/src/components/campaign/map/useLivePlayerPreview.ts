import { useEffect, useRef, useState } from 'react';
import api from '@/services/api';
import type { CampaignMap, Token } from '@/types';
import type { WallSegment } from '@/types/walls';
import type { ResolvedPreviewSelection } from './previewSelection';

interface DecodedPreview {
  map: CampaignMap;
  choice: ResolvedPreviewSelection;
  epoch: number;
  inputs: object;
  picture: HTMLImageElement | null;
  tokens: Token[];
  doors: WallSegment[];
}

/** The GM's picker follows live map updates. Only the last decoded bitmap can be
 * reused, and only after the server confirms its key for the new perspective. */
export function useLivePlayerPreview(map: CampaignMap | null, choice: ResolvedPreviewSelection | null, epoch: number, inputs: object) {
  const [view, setView] = useState<DecodedPreview | null>(null);
  const cached = useRef<{ key: string; image: HTMLImageElement } | null>(null);
  useEffect(() => {
    if (!map || !choice) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const last = cached.current;
        const frame = await api.livePlayerPreview(map.campaignId, map.id, choice, last?.key, controller.signal);
        let picture = null;
        if (frame.terrain?.data) {
          picture = new Image();
          picture.src = 'data:image/png;base64,' + frame.terrain.data;
          await picture.decode();
        } else if (frame.terrain && last?.key === frame.terrain.key) {
          picture = last.image;
        }
        if (controller.signal.aborted) return;
        if (frame.terrain && picture) cached.current = { key: frame.terrain.key, image: picture };
        setView({ map, choice, epoch, inputs, picture, tokens: frame.tokens, doors: frame.doors });
        if (frame.refreshInMs != null) timer = setTimeout(() => { setView(null); void load(); }, frame.refreshInMs);
      } catch {
        if (!controller.signal.aborted) {
          setView(null);
          timer = setTimeout(load, 2000);
        }
      }
    };
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [map, choice, epoch, inputs]);
  return view && view.map === map && view.choice === choice && view.epoch === epoch && view.inputs === inputs ? view : null;
}
