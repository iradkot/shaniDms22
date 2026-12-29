import React, {useEffect, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import {MAX_MEMORY_NOTES} from '../../modules/ai';
import {formatDateTime} from '../time/formatEventTime';
import {chatStyles} from './ChatTheme';
import {
  categories,
  MemoryAction,
  MemoryNoteEditor,
  type MemoryProps,
  useMemoryWrite,
} from './MemoryNoteEditor';

const COPY = {
  he: {
    suggestion: 'הצעה לזיכרון',
    update: 'עדכון לזיכרון',
    previous: 'נשמר בעבר',
    hint: 'באישור שלך, הפרט יישמר במכשיר ויישלח ל־AI לפי הצורך.',
    remember: 'זכור להמשך',
    replace: 'עדכון',
    edit: 'עריכה',
    dismiss: 'רק לשיחה הזו',
    saved: 'נשמר לשיחות הבאות',
    list: 'פרטים שמורים',
    add: 'הוספה',
    full: 'כדי לשמור פרט חדש, יש למחוק אחד מהפרטים השמורים.',
    remove: 'מחיקה',
    confirm: 'למחוק מהזיכרון? ההודעות בשיחה יישארו.',
    cancel: 'ביטול',
  },
  en: {
    suggestion: 'Suggested memory',
    update: 'Update to a saved memory',
    previous: 'Previously saved',
    hint: 'If saved on this device, this detail may be shared with AI when relevant.',
    remember: 'Remember',
    replace: 'Update',
    edit: 'Edit',
    dismiss: 'This chat only',
    saved: 'Saved for future chats',
    list: 'Saved details',
    add: 'Add',
    full: 'Remove a saved detail to make room for a new one.',
    remove: 'Delete',
    confirm: 'Delete this memory? Messages will stay in the chat.',
    cancel: 'Cancel',
  },
};

/** This is an optional local action. None of these buttons sends a chat turn. */
export function MemorySuggestion({locale, runtime}: MemoryProps) {
  const {s, colors} = useStyles();
  const copy = COPY[locale];
  const rtl = locale === 'he';
  const {patientMemory, memorySuggestion: suggestion} = runtime.snapshot;
  const {saveMemoryNote, dismissMemorySuggestion} = runtime;
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const {busy, error, write, reset} = useMemoryWrite({locale, runtime});
  useEffect(() => {
    if (saved) {
      const timer = setTimeout(() => setSaved(false), 2500);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [saved]);

  if (!patientMemory?.enabled || !saveMemoryNote || !dismissMemorySuggestion) {
    return null;
  }
  if (saved) {
    return (
      <View style={[s.card, s.saved, s.row, rtl && s.reverse]}>
        <Icon name="bookmark-check" size={18} color={colors.teal} />
        <Text
          accessibilityLiveRegion="polite"
          style={[s.heading, rtl && s.rtl]}>
          {copy.saved}
        </Text>
      </View>
    );
  }
  if (!suggestion) {
    return null;
  }

  const notes = patientMemory.notes ?? [];
  const previous = notes.find(note => note.id === suggestion.replacesId);
  if (suggestion.replacesId && !previous) {
    return null;
  }
  const full = !previous && notes.length >= MAX_MEMORY_NOTES;
  const draft = {
    ...(previous ? {id: previous.id} : {}),
    text: suggestion.text,
    category: suggestion.category,
  };
  const save = async (note: Parameters<typeof saveMemoryNote>[0]) => {
    if (await write(() => saveMemoryNote(note))) {
      setSaved(true);
      setEditing(false);
    }
  };
  return (
    <View style={s.card} testID="ai-memory-suggestion">
      <View style={[s.row, rtl && s.reverse]}>
        <Icon name="bookmark-outline" size={18} color={colors.teal} />
        <Text style={[s.heading, rtl && s.rtl]}>
          {previous ? copy.update : copy.suggestion}
        </Text>
      </View>
      {previous ? (
        <Text style={[s.hint, rtl && s.rtl]}>
          {copy.previous + ' · ' + previous.text}
        </Text>
      ) : null}
      {!editing ? (
        <Text selectable style={[s.text, rtl && s.rtl]}>
          {draft.text}
        </Text>
      ) : null}
      <Text style={[s.hint, rtl && s.rtl]}>{full ? copy.full : copy.hint}</Text>
      {editing ? (
        <MemoryNoteEditor
          locale={locale}
          initial={draft}
          busy={busy}
          onCancel={() => {
            reset();
            setEditing(false);
          }}
          onSave={save}
        />
      ) : (
        <View style={[s.row, rtl && s.reverse]}>
          {!full ? (
            <>
              <MemoryAction
                label={previous ? copy.replace : copy.remember}
                testID="ai-memory-remember"
                tone="primary"
                disabled={busy}
                onPress={() => save(draft)}
              />
              <MemoryAction
                label={copy.edit}
                testID="ai-memory-edit"
                disabled={busy}
                onPress={() => {
                  reset();
                  setEditing(true);
                }}
              />
            </>
          ) : null}
          <MemoryAction
            label={copy.dismiss}
            testID="ai-memory-dismiss"
            tone="muted"
            disabled={busy}
            onPress={dismissMemorySuggestion}
          />
        </View>
      )}
      {error}
    </View>
  );
}

type Edit = {kind: 'add'} | {kind: 'edit' | 'delete'; id: string};

export function SavedMemoryNotes({
  locale,
  runtime,
  enabled,
}: MemoryProps & {enabled: boolean}) {
  const {s} = useStyles();
  const copy = COPY[locale];
  const rtl = locale === 'he';
  const {patientMemory} = runtime.snapshot;
  const {saveMemoryNote, deleteMemoryNote} = runtime;
  const [action, setAction] = useState<Edit>();
  const {write, busy, error, reset} = useMemoryWrite({locale, runtime});
  if (
    !patientMemory ||
    !saveMemoryNote ||
    !deleteMemoryNote ||
    (!patientMemory.enabled && !patientMemory.notes?.length)
  ) {
    return null;
  }

  const canWrite = enabled && patientMemory.enabled;
  const notes = patientMemory.notes ?? [];
  const full = notes.length >= MAX_MEMORY_NOTES;
  const select = (next?: Edit) => {
    reset();
    setAction(next);
  };
  const commit = async (request: () => Promise<void>) => {
    if (await write(request)) {
      select();
    }
  };
  const editor = {
    locale,
    busy,
    onSave: (note: Parameters<typeof saveMemoryNote>[0]) =>
      commit(() => saveMemoryNote(note)),
    onCancel: () => select(),
  };
  return (
    <View style={s.section} testID="ai-memory-saved-notes">
      <View style={[s.row, rtl && s.reverse]}>
        <Text style={[s.title, rtl && s.rtl]}>
          {copy.list + ' (' + notes.length + ')'}
        </Text>
        {canWrite && !action && !full ? (
          <MemoryAction
            label={copy.add}
            testID="ai-memory-add"
            disabled={busy}
            onPress={() => select({kind: 'add'})}
          />
        ) : null}
      </View>
      {full ? <Text style={[s.hint, rtl && s.rtl]}>{copy.full}</Text> : null}
      {canWrite && action?.kind === 'add' ? (
        <>
          <MemoryNoteEditor {...editor} />
          {error}
        </>
      ) : null}
      {notes.map((note, index) => {
        const current =
          action && action.kind !== 'add' && action.id === note.id
            ? action.kind
            : undefined;
        const remove = current === 'delete';
        return (
          <View
            key={note.id}
            style={s.entry}
            testID={'ai-memory-note-' + index}>
            <Text style={[s.hint, rtl && s.rtl]}>
              {categories[locale][note.category] +
                ' · ' +
                formatDateTime(note.updatedAt, locale)}
            </Text>
            {canWrite && current === 'edit' ? (
              <MemoryNoteEditor {...editor} initial={note} />
            ) : (
              <>
                <Text selectable style={[s.text, rtl && s.rtl]}>
                  {note.text}
                </Text>
                {remove ? (
                  <Text style={[s.hint, rtl && s.rtl]}>{copy.confirm}</Text>
                ) : null}
                {!action || remove ? (
                  <View style={[s.row, rtl && s.reverse]}>
                    {canWrite || remove ? (
                      <MemoryAction
                        label={remove ? copy.cancel : copy.edit}
                        testID={
                          (remove
                            ? 'ai-memory-note-cancel-'
                            : 'ai-memory-note-edit-') + index
                        }
                        disabled={busy}
                        onPress={() =>
                          select(
                            remove ? undefined : {kind: 'edit', id: note.id},
                          )
                        }
                      />
                    ) : null}
                    <MemoryAction
                      label={copy.remove}
                      tone="danger"
                      testID={
                        (remove
                          ? 'ai-memory-note-confirm-'
                          : 'ai-memory-note-delete-') + index
                      }
                      disabled={busy}
                      onPress={() =>
                        remove
                          ? commit(() => deleteMemoryNote(note.id))
                          : select({kind: 'delete', id: note.id})
                      }
                    />
                  </View>
                ) : null}
              </>
            )}
            {current ? error : null}
          </View>
        );
      })}
    </View>
  );
}

const useStyles = chatStyles(colors =>
  StyleSheet.create({
    rtl: {textAlign: 'right', writingDirection: 'rtl'},
    reverse: {flexDirection: 'row-reverse'},
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      columnGap: 8,
      rowGap: 4,
    },
    card: {
      backgroundColor: colors.soft,
      paddingHorizontal: 12,
      paddingTop: 12,
      paddingBottom: 4,
      borderRadius: 16,
      marginTop: 4,
      borderWidth: 1,
      borderColor: colors.border,
    },
    saved: {paddingBottom: 12},
    heading: {
      color: colors.teal,
      fontSize: 14,
      lineHeight: 20,
      fontWeight: '700',
      flexShrink: 1,
    },
    title: {
      flex: 1,
      color: colors.ink,
      fontSize: 14,
      lineHeight: 20,
      fontWeight: '700',
    },
    section: {
      borderTopWidth: 1,
      borderTopColor: colors.border,
      marginTop: 14,
      paddingTop: 8,
    },
    entry: {borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 6},
    hint: {fontSize: 12, lineHeight: 18, color: colors.muted, marginTop: 4},
    text: {fontSize: 15, lineHeight: 22, color: colors.ink, marginTop: 6},
  }),
);
