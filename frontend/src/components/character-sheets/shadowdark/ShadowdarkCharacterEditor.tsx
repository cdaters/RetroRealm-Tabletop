import { SHEET_SHORT_TEXT_MAX } from '@/constants/sheetLimits';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Character, CharacterData } from '@/types';
import type { ShadowdarkCharacterData, ShadowdarkContentSnapshot } from '@/types/game-systems';
import AssetPicker from '../../assets/AssetPicker';
import { AssetType } from '@/types';
import { extractAssetId } from '@/utils/assetUrl';
import { useServerConfigQuery } from '@/hooks/queries';
import { apiErrorMessage, apiValidationIssues } from '@/utils/errors';
import { tokenPictureProblem, uploadTokenPicture } from '@/utils/tokenPicture';
import Button from '../../ui/Button';
import PortraitNotes from '../PortraitNotes';
import { ShadowdarkFields } from './ShadowdarkFields';
import { ShadowdarkHeader, ShadowdarkSections, ShadowdarkSummary } from './ShadowdarkLayout';
import { ShadowdarkContentChoices } from './ShadowdarkContentChoices';
import { ShadowdarkEquipmentReview } from './ShadowdarkEquipmentReview';
import { randomId } from '@/utils/uuid';
import type { ShadowdarkItem } from '@/types/game-systems/shadowdark';
import { listIsFull } from '../ListLimitNote';
import { toStoredHexColor } from '@/utils/themeColor';

type ShadowdarkDraft = ShadowdarkCharacterData & { inventoryChoices?: { itemId: string; id: string; revision: number }[]; contentChoices?: { id: string; revision: number }[] };

interface Props {
  character: Character;
  onSave: (data: CharacterData, showToast?: boolean, tokenImageUrl?: string) => Promise<void>;
  onCancel: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  onDone?: () => void;
  allowTokenPicture?: boolean;
  isTemplate?: boolean;
}

export function ShadowdarkCharacterEditor({
  character, onSave, onCancel, onDirtyChange, onDone, allowTokenPicture = true, isTemplate,
}: Props) {
  const [sheet, setSheet] = useState<ShadowdarkDraft>(() => ({
    ...(character.data as ShadowdarkCharacterData | undefined),
    characterName: (character.data as ShadowdarkCharacterData | undefined)?.characterName ?? character.name,
  }));
  // An existing asset and a pending upload are alternative portrait choices.
  // undefined keeps the stored portrait; an empty address clears it.
  const [libraryPicture, setLibraryPicture] = useState<string>();
  const chosenAddress = useRef<string | undefined>(undefined);
  const current = useRef(sheet);
  const saved = useRef(JSON.stringify(sheet));
  const [review, setReview] = useState<ShadowdarkContentSnapshot>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [picture, setPicture] = useState<File>();
  const [pictureError, setPictureError] = useState<string>();
  const portraitPanel = useRef<HTMLDetailsElement>(null);
  const [uploadPreview, setUploadPreview] = useState<string>();
  useEffect(() => {
    if (!picture) { setUploadPreview(undefined); return; }
    const url = URL.createObjectURL(picture);
    setUploadPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [picture]);
  function editPortrait() {
    if (!portraitPanel.current) return;
    portraitPanel.current.open = true;
    portraitPanel.current.querySelector('summary')?.focus();
  }
  const pictureRef = useRef<File | undefined>(undefined);
  const fileInput = useRef<HTMLInputElement>(null);
  const uploadedPicture = useRef<{ file: File; url: string } | undefined>(undefined);
  const { data: serverConfig } = useServerConfigQuery();

  function update(patch: Partial<ShadowdarkDraft>) {
    const next = { ...current.current, ...patch };
    if (patch.inventory) setReview(undefined);
    if (patch.inventory && next.inventoryChoices) {
      const retained = next.inventoryChoices.filter(choice => patch.inventory?.some(row => row.itemId === choice.itemId));
      next.inventoryChoices = retained.length ? retained : undefined;
    }
    current.current = next;
    setSheet(next);
    onDirtyChange?.(JSON.stringify(next) !== saved.current || Boolean(pictureRef.current) || chosenAddress.current !== undefined);
  }

  function applyEquipment(index: number, item: ShadowdarkItem) {
    if (!item.equipment) return;
    const inventory = current.current.inventory ?? [];
    const itemId = item.itemId ?? randomId();
    const row = { ...item, itemId };
    const { id, revision } = item.equipment.definition;
    update({
      inventory: index < 0 ? [...inventory, row] : inventory.map((value, at) => at === index ? row : value),
      inventoryChoices: [...(current.current.inventoryChoices ?? []).filter(choice => choice.itemId !== itemId), { itemId, id, revision }],
    });
    setReview(undefined);
  }

  function chooseContent(snapshot: ShadowdarkContentSnapshot) {
    const { id, revision, category, name } = snapshot.definition;
    const existing = current.current.contentSelections ?? [];
    const single = ['ancestry', 'class', 'casting-profile', 'deity', 'alignment', 'background', 'patron'].includes(category);
    const kept = existing.filter(item => item.definition.id !== id && (!single || item.definition.category !== category));
    if (category === 'equipment') { setReview(snapshot); return; }
    if (kept.length >= 32) {
      setError('A sheet can record up to 32 content selections.');
      return;
    }
    const isNew = !existing.some(item => item.definition.id === id);
    if (category === 'spell' && isNew && listIsFull(current.current.spells ?? [])) {
      setError('The spell list is full.'); return;
    }
    const languages = [current.current.languages, name].filter(Boolean).join(', ');
    if (category === 'language' && isNew && languages.length > SHEET_SHORT_TEXT_MAX) {
      setError('The languages field is full.'); return;
    }
    const keptIds = new Set(kept.map(item => item.definition.id));
    update({
      contentSelections: [...kept, snapshot],
      contentChoices: [...(current.current.contentChoices ?? []).filter(item => keptIds.has(item.id)), { id, revision }],
      ...(['ancestry', 'background', 'deity', 'alignment'].includes(category) ? { [category]: name } : {}),
      ...(category === 'language' && isNew ? { languages } : {}),
      ...(snapshot.definition.category === 'spell' && isNew ? { spells: [...(current.current.spells ?? []), { name, tier: snapshot.definition.tier }] } : {}),
      ...(category === 'class' ? { characterClass: name } : {}),
    });
  }

  function removeContent(id: string) {
    const remaining = current.current.contentChoices?.filter(item => item.id !== id);
    update({
      contentSelections: current.current.contentSelections?.filter(item => item.definition.id !== id),
      contentChoices: remaining?.length ? remaining : undefined,
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const snapshot = current.current;
    const file = pictureRef.current;
    const address = chosenAddress.current;
    setSaving(true);
    setError(undefined);
    try {
      if (file && uploadedPicture.current?.file !== file) {
        uploadedPicture.current = { file, url: await uploadTokenPicture(file, snapshot.characterName, character.campaignId) };
      }
      await onSave(snapshot, true, file ? uploadedPicture.current?.url : address);
      const stored = { ...snapshot, contentChoices: undefined, inventoryChoices: undefined };
      saved.current = JSON.stringify(stored);
      current.current = stored;
      setSheet(stored);
      if (pictureRef.current === file) {
        pictureRef.current = undefined;
        if (fileInput.current) fileInput.current.value = '';
        setPicture(undefined);
      }
      if (chosenAddress.current === address) {
        chosenAddress.current = undefined;
        setLibraryPicture(undefined);
      }
      const dirty = JSON.stringify(current.current) !== saved.current || Boolean(pictureRef.current) || chosenAddress.current !== undefined;
      onDirtyChange?.(dirty);
      if (!dirty) onDone?.();
    } catch (cause) {
      const detail = (apiValidationIssues(cause) ?? []).slice(0, 4).map(issue => `${issue.path} — ${issue.message}`).join(' · ');
      setError([apiErrorMessage(cause) ?? 'The character could not be saved.', detail].filter(Boolean).join(' '));
    } finally {
      setSaving(false);
    }
  }

  return <form noValidate onSubmit={submit} className="rounded-lg bg-paper text-ink">
    <ShadowdarkHeader sheet={sheet} name={sheet.characterName.trim() || character.name}
      portrait={uploadPreview ?? libraryPicture ?? character.tokenImageUrl} owner={sheet.playerName}
      onEditPortrait={allowTokenPicture && !saving ? editPortrait : undefined} />
    <ShadowdarkSummary sheet={sheet} />
    <fieldset disabled={saving} className="min-w-0">
        <details ref={portraitPanel} className="rounded-lg border border-ink/15 px-3">
          <summary className="cursor-pointer py-2.5 text-sm font-semibold">{allowTokenPicture ? 'Portrait and header color' : 'Header color'}</summary>
          <div className="space-y-3 border-t border-ink/10 py-3">
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-sm">Header color
                <input className="h-10 w-12 cursor-pointer rounded border border-ink/20 bg-paper" type="color"
                  value={toStoredHexColor(sheet.themeColor ?? '') ?? '#525252'} onChange={event => update({ themeColor: event.target.value })} />
              </label>
              {sheet.themeColor && <Button type="button" size="sm" variant="secondary" onClick={() => update({ themeColor: '' })}>Use theme color</Button>}
            </div>
            {allowTokenPicture && <div className="space-y-3">
              <label className="block text-sm">
                Upload token picture
                <input ref={fileInput} className="block max-w-full text-sm" type="file" accept="image/*" onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (!file) return;
                  const problem = tokenPictureProblem(file, serverConfig);
                  setPictureError(problem ?? undefined);
                  if (problem) return;
                  chosenAddress.current = undefined;
                  setLibraryPicture(undefined);
                  pictureRef.current = file;
                  setPicture(file);
                  onDirtyChange?.(Boolean(file) || JSON.stringify(current.current) !== saved.current);
                }} />
              </label>
              <AssetPicker label="Character portrait" type={AssetType.TOKEN} allowUpload={false}
                selectedAssetId={picture ? null : extractAssetId(libraryPicture ?? character.tokenImageUrl ?? '')}
                onSelect={(asset) => {
                  const address = asset ? `/api/assets/tokens/${asset.id}` : '';
                  chosenAddress.current = address;
                  setLibraryPicture(address);
                  if (fileInput.current) fileInput.current.value = '';
                  pictureRef.current = undefined;
                  setPicture(undefined);
                  setPictureError(undefined);
                  onDirtyChange?.(true);
                }} />
              {(picture || libraryPicture || (libraryPicture === undefined && character.tokenImageUrl)) &&
                <Button type="button" size="sm" variant="secondary" onClick={() => {
                  chosenAddress.current = '';
                  setLibraryPicture('');
                  if (fileInput.current) fileInput.current.value = '';
                  pictureRef.current = undefined;
                  setPicture(undefined);
                  setPictureError(undefined);
                  onDirtyChange?.(true);
                }}>Remove portrait</Button>}
              {picture && <p className="text-sm">{picture.name}</p>}
              <PortraitNotes error={pictureError} personal={!character.campaignId}
                errorClassName="text-danger-ink" noteClassName="text-ink-muted" />

            </div>}
          </div>
        </details>
      <ShadowdarkSections sheet={sheet} editing render={section => <>
        <ShadowdarkFields sheet={sheet} section={section} update={update} picker={category => <div key={category} className="space-y-2"><ShadowdarkContentChoices field={category} section={section} character={character} isTemplate={isTemplate}
          selections={sheet.contentSelections ?? []} pending={sheet.contentChoices ?? []}
          choose={chooseContent} remove={removeContent} />
          {category === 'equipment' && review && <ShadowdarkEquipmentReview key={review.definition.id} snapshot={review} rows={sheet.inventory ?? []}
            apply={applyEquipment} cancel={() => setReview(undefined)} />}
        </div>} />


      </>} />
    </fieldset>
    <div className="sticky bottom-0 z-10 space-y-2 border-t border-ink/15 bg-paper px-3 py-3 sm:px-5">
      {error && <p role="alert" className="text-sm text-danger-ink">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onCancel} disabled={saving}>Cancel</Button>
        <Button type="submit" disabled={saving || !sheet.characterName.trim()}>{saving ? 'Saving…' : 'Save'}</Button>
      </div>
    </div>
  </form>;
}
