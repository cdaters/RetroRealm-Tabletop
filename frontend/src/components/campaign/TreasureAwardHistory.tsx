import type { AwardSummary, TreasureWorkspace } from '@/types/treasure';

export function ShareDetails({ summary }: { summary: AwardSummary }) {
  return <ul className="space-y-1">{summary.shares.map(s => <li key={s.id}>
    <strong>{s.name}</strong> · {s.coins.gp} gp, {s.coins.sp} sp, {s.coins.cp} cp
    {s.xp !== null && ' · ' + s.xp + ' XP'}{s.items.map((item, i) => <span key={i}> · {item.quantity} × {item.name}</span>)}
  </li>)}
    <li>Coins left unassigned · {summary.remainder.gp} gp, {summary.remainder.sp} sp, {summary.remainder.cp} cp</li>
  </ul>;
}

export default function TreasureAwardHistory({ awards = [] }: { awards: TreasureWorkspace['treasureAwards'] }) {
  if (!awards.length) return null;
  return <details><summary>Recent awards</summary>
    {awards.map(a => <section key={a.requestId} className="my-2"><strong>{a.summary.parcel}</strong>
      <span> · {new Date(a.createdAt).toLocaleString()}</span><ShareDetails summary={a.summary} /></section>)}
  </details>;
}
