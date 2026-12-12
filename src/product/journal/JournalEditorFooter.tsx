import React from 'react';
import {
  JournalButton,
  JournalField,
  JournalFormActions,
} from './JournalControls';
import type {JournalPresentationLocale} from './presentJournalError';

const COPY = {
  en: {
    notes: 'Notes',
    tags: 'Tags, separated by commas',
    saving: 'Saving…',
    cancel: 'Cancel',
  },
  he: {
    notes: 'הערות',
    tags: 'תגיות, מופרדות בפסיקים',
    saving: 'שומר…',
    cancel: 'ביטול',
  },
} as const;

interface JournalDraft {
  readonly notes: string;
  readonly tags: string;
}

interface EditorActions {
  readonly busy: boolean;
  readonly onSave: () => void;
  readonly onCancel: () => void;
  readonly locale: JournalPresentationLocale;
}

export interface JournalEditorProps<Draft extends JournalDraft>
  extends EditorActions {
  readonly draft: Draft;
  readonly mode: 'create' | 'edit';
  readonly onChange: React.Dispatch<React.SetStateAction<Draft>>;
}

export function journalDraftUpdater<Draft>(
  onChange: React.Dispatch<React.SetStateAction<Draft>>,
) {
  return <Key extends keyof Draft>(key: Key, value: Draft[Key]): void =>
    onChange(current => ({...current, [key]: value}));
}

export function JournalEditorFooter({
  draft,
  prefix,
  locale,
  busy,
  update,
  saveLabel,
  onSave,
  onCancel,
  children,
}: EditorActions & {
  readonly draft: JournalDraft;
  readonly prefix: string;
  readonly saveLabel: string;
  readonly update: (key: keyof JournalDraft, value: string) => void;
  readonly children?: React.ReactNode;
}) {
  const copy = COPY[locale];
  return (
    <>
      <JournalField
        label={copy.notes}
        locale={locale}
        multiline
        onChangeText={value => update('notes', value)}
        testID={`${prefix}-notes`}
        value={draft.notes}
      />
      <JournalField
        label={copy.tags}
        locale={locale}
        onChangeText={value => update('tags', value)}
        testID={`${prefix}-tags`}
        value={draft.tags}
      />
      {children}
      <JournalFormActions locale={locale}>
        <JournalButton
          disabled={busy}
          label={busy ? copy.saving : saveLabel}
          onPress={onSave}
          testID={`${prefix}-save`}
          tone="primary"
        />
        <JournalButton
          disabled={busy}
          label={copy.cancel}
          onPress={onCancel}
          testID={`${prefix}-cancel`}
          tone="quiet"
        />
      </JournalFormActions>
    </>
  );
}
