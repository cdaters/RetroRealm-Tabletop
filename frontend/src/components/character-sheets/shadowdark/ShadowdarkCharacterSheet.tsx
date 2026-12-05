import { useEffect, useEffectEvent, useState } from 'react';
import type { CharacterSheetProps } from '../types';
import { ShadowdarkCharacterEditor } from './ShadowdarkCharacterEditor';
import { ShadowdarkCharacterView } from './ShadowdarkCharacterView';

export default function ShadowdarkCharacterSheet({
  character, mode, onSave, onCancel, onDirtyChange, onEditStart, allowTokenPicture, isTemplate,
}: CharacterSheetProps & { isTemplate?: boolean }) {
  const [editing, setEditing] = useState(mode === 'edit');
  const editStarted = useEffectEvent(() => onEditStart?.());
  useEffect(() => {
    if (editing) editStarted();
  }, [editing]);

  if (editing && onSave) {
    return <ShadowdarkCharacterEditor
      key={character.id}
      character={character}
      onSave={onSave}
      onCancel={() => {
        onDirtyChange?.(false);
        setEditing(false);
        onCancel?.();
      }}
      onDirtyChange={onDirtyChange}
      onDone={() => setEditing(false)}
      allowTokenPicture={allowTokenPicture}
      isTemplate={isTemplate}
    />;
  }
  return <ShadowdarkCharacterView character={character} onEdit={onSave && (() => setEditing(true))} />;
}
