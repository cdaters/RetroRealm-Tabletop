import { useEffect, useState } from 'react';
import { optionalSessionStorage, optionalStorage } from '@/utils/optionalStorage';
import { validCalibration, type DisplayCalibration } from '@/utils/tabletopScale';

const profilesKey = 'retrorealm.tabletop.scale.profiles';
const activeKey = 'retrorealm.tabletop.scale.active';

function loadProfiles(): DisplayCalibration[] {
  try {
    const saved: unknown = JSON.parse(optionalStorage.getItem(profilesKey) ?? '[]');
    return Array.isArray(saved) ? saved.filter(validCalibration) : [];
  } catch {
    return [];
  }
}

function currentViewport() {
  return {
    width: window.innerWidth,
    height: window.innerHeight,
    pixelRatio: (window.devicePixelRatio || 1) * (window.visualViewport?.scale || 1),
  };
}

export function useTabletopScale(paired: boolean) {
  const [profiles, setProfiles] = useState(loadProfiles);
  const [selected, setSelected] = useState(() => optionalSessionStorage.getItem(activeKey) ?? '');
  const [viewport, setViewport] = useState(currentViewport);
  const active = paired ? profiles.find(profile => profile.name === selected) : undefined;
  const calibrated = Boolean(active);

  useEffect(() => {
    if (!paired) return;
    let last = currentViewport();
    setViewport(last);
    function update() {
      const next = currentViewport();
      if (next.width === last.width && next.height === last.height && next.pixelRatio === last.pixelRatio) return;
      last = next;
      setViewport(next);
    }
    window.addEventListener('resize', update);
    window.visualViewport?.addEventListener('resize', update);
    // A display density change can leave both CSS viewport dimensions unchanged.
    // Some browsers issue no resize or resolution event in that case.
    const timer = calibrated ? window.setInterval(() => {
      if (!document.hidden) update();
    }, 1000) : undefined;
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('resize', update);
      window.visualViewport?.removeEventListener('resize', update);
    };
  }, [paired, calibrated]);

  function select(name: string) {
    setSelected(name);
    optionalSessionStorage.setItem(activeKey, name);
  }
  function save(profile: DisplayCalibration) {
    const next = [...profiles.filter(saved => saved.name !== profile.name), profile];
    optionalStorage.setItem(profilesKey, JSON.stringify(next));
    setProfiles(next);
    select(profile.name);
  }
  return { profiles, viewport, select, save, active };
}
