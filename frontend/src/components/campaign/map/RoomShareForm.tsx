import { useEffect, useState } from 'react';
import type { LocationDiscovery, MapLocation, RoomShareAudience, RoomShareReview } from '@/types/mapLocations';
import { api } from '@/services/api';
import { apiErrorText } from '@/utils/errors';
import Button from '@/components/ui/Button';
import Field from '@/components/ui/Field';
import { Input, Textarea } from '@/components/ui/Input';

export default function RoomShareForm({ campaignId, mapId, room, initial, busy, onShare }: {
  campaignId: string; mapId: string; room: MapLocation; initial: LocationDiscovery; busy: boolean;
  onShare: (discovery: LocationDiscovery, review: RoomShareAudience) => Promise<void>;
}) {
  const [title, setTitle] = useState(initial.title);
  const [text, setText] = useState(initial.text);
  const [audience, setAudience] = useState<RoomShareAudience['audience']>(room.published?.audience ?? (room.published ? 'campaign' : []));
  const [withPicture, setWithPicture] = useState(false);
  const [withDisplay, setWithDisplay] = useState(false);
  const [review, setReview] = useState<RoomShareReview>();
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    setReview(undefined);
    setError('');
    api.reviewRoomShare(campaignId, mapId, room.id, room.revision, withPicture).then(result => {
      if (current) setReview(result);
    }).catch(reason => { if (current) setError(apiErrorText(reason) ?? 'Could not review this discovery.'); });
    return () => { current = false; };
  }, [campaignId, mapId, room.id, room.revision, withPicture]);
  const hasAudience = audience === 'campaign' || audience.length > 0 || (withDisplay && !!review?.display);
  return <form className="space-y-2" onSubmit={event => {
    event.preventDefault();
    if (review && hasAudience && (!withPicture || review.picture)) void onShare({ title, text }, {
      audience, display: withDisplay ? review.display : null, picture: withPicture ? review.picture!.digest : null,
    });
  }}>
    <Field label="Discovery title">{props => <Input {...props} value={title} maxLength={100} required onChange={e => setTitle(e.target.value)} />}</Field>
    <Field label="What players can read">{props => <Textarea {...props} value={text} maxLength={12000} required onChange={e => setText(e.target.value)} />}</Field>
    {room.details.artworkId && <label className="flex gap-2"><input type="checkbox" checked={withPicture} onChange={e => setWithPicture(e.target.checked)} />Include saved room picture</label>}
    {withPicture && review?.picture && <img className="max-h-48" alt="Picture to share" src={review.picture.preview} />}
    <fieldset className="space-y-1"><legend>Who can see this discovery?</legend>
      <label className="flex gap-2"><input type="checkbox" checked={audience === 'campaign'} onChange={e => setAudience(e.target.checked ? 'campaign' : [])} />All campaign members</label>
      {audience !== 'campaign' && review?.members.map(member => <label className="flex gap-2" key={member.id}>
        <input type="checkbox" checked={audience.includes(member.id)} onChange={e => setAudience(e.target.checked ? [...audience, member.id] : audience.filter(id => id !== member.id))} />
        {member.user.displayName} ({member.role.toLowerCase()})
      </label>)}
      {review?.display && <label className="flex gap-2"><input type="checkbox" checked={withDisplay} onChange={e => setWithDisplay(e.target.checked)} />Paired tabletop display</label>}
    </fieldset>
    {error && <p role="alert">{error}</p>}
    <Button type="submit" size="sm" disabled={busy || !review || !hasAudience || (withPicture && !review.picture)}>Share discovery</Button>
  </form>;
}
