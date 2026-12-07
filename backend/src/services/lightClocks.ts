import type { LightClock, Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import type { LightClockSnapshot } from '../types/walls';
import { inBackground } from '../utils/backgroundWork';
import { managedLights } from '../utils/mapLights';

export const NO_LIGHT_CLOCKS: ReadonlyMap<string, LightClockSnapshot> = new Map();

export function clockSnapshot(clock: LightClock, serverTime: number): LightClockSnapshot {
  const { id, deadline, remainingMs, remainingRounds, roundPaused, revision, shared } = clock;
  return { id, deadline: deadline?.getTime() ?? null, remainingMs, revision, shared, serverTime,
    ...(remainingRounds == null ? {} : { remainingRounds, roundPaused }),
  };
}

/** One clock read per batch; legacy maps do not need the clock relation. */
export async function loadLightClocks(
  maps: ReadonlyArray<{ campaignId: string; lights: unknown }>,
  db: Pick<Prisma.TransactionClient, 'lightClock'> = prisma,
  now = Date.now()
): Promise<ReadonlyMap<string, LightClockSnapshot>> {
  const ids = new Set<string>();
  const campaigns = new Set<string>();
  for (const map of maps) {
    for (const light of managedLights(map.lights)) {
      const id = light.management.fuel?.clockId;
      if (id) {
        ids.add(id);
        campaigns.add(map.campaignId);
      }
    }
  }
  if (!ids.size) return NO_LIGHT_CLOCKS;
  const clocks = await db.lightClock.findMany({
    where: { id: { in: [...ids] }, campaignId: { in: [...campaigns] } },
  });
  return new Map(clocks.map((clock) => [clock.id, clockSnapshot(clock, now)]));
}

/** Reconciliation is safe on startup, after a delay, or across server processes. */
export async function expireLightClocks(now = Date.now()): Promise<string[]> {
  const expired = await prisma.lightClock.updateManyAndReturn({
    where: { remainingRounds: null, deadline: { lte: new Date(now) } },
    data: { deadline: null, remainingMs: 0, revision: { increment: 1 } },
    select: { id: true },
  });
  return expired.map((clock) => clock.id);
}


const RECONCILE_MS = 30_000;
const RETRY_MS = 1000;
let wakeCurrentSweep: (() => void) | undefined;

/** Wake the process after a committed start or resume adds a new deadline. */
export function wakeLightSweep(): void {
  wakeCurrentSweep?.();
}

/** Sleep until the nearest deadline with a backstop for cross-process writes. */
export function startLightSweep(publish: (expired: string[]) => Promise<void>): () => void {
  const pending = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let requested = false;
  let stopped = false;

  const schedule = (delay: number) => {
    clearTimeout(timer);
    if (stopped) return;
    timer = setTimeout(run, delay);
    timer.unref();
  };

  function run(): void {
    running = true;
    requested = false;
    inBackground('expired light clocks reconciled', async () => {
      let delay = RETRY_MS;
      try {
        for (const id of await expireLightClocks()) pending.add(id);
        if (pending.size) {
          await publish([...pending]);
          pending.clear();
        }
        const next = await prisma.lightClock.findFirst({
          where: { deadline: { not: null } },
          orderBy: { deadline: 'asc' },
          select: { deadline: true },
        });
        delay = next?.deadline ? Math.min(RECONCILE_MS, Math.max(0, next.deadline.getTime() - Date.now())) : RECONCILE_MS;
      } finally {
        running = false;
        schedule(requested ? 0 : delay);
      }
    });
  }

  wakeCurrentSweep = () => {
    if (running) requested = true;
    else schedule(0);
  };
  schedule(0);
  return () => {
    stopped = true;
    clearTimeout(timer);
    wakeCurrentSweep = undefined;
  };
}
