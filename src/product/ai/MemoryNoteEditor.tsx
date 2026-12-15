import React, {useEffect, useRef, useState} from 'react';
import {
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  MAX_MEMORY_NOTE_LENGTH,
  type AiLocale,
  type AiMemoryCategory,
  type AiMemoryNote,
} from '../../modules/ai';
import {validNoteText} from '../../services/personalChat/memoryNotes';
import {recommendationColors as colors} from './RecommendationControls';
import type {AiAnalystModuleRuntime} from './runtime';

export type MemoryProps = {locale: AiLocale; runtime: AiAnalystModuleRuntime};
type Draft = Pick<AiMemoryNote, 'text' | 'category'> & {id?: string};

const COPY = {
  he: {
    input: 'מה לזכור לשיחות הבאות?',
    example: 'למשל, בדרך כלל אני יוצאת להליכה אחרי ארוחת הערב',
    cancel: 'ביטול',
    save: 'שמירה',
    invalid: 'כתבו פרט קצר בלי קישורים, פרטי קשר או סיסמאות.',
    failed: 'השינוי לא נשמר. אפשר לערוך את הטקסט או לנסות שוב.',
  },
  en: {
    input: 'What should I remember for future chats?',
    example: 'For example, I usually go for a walk after dinner',
    cancel: 'Cancel',
    save: 'Save',
    invalid: 'Use a short note without links, contact details or passwords.',
    failed: 'Changes were not saved. Edit the text or try again.',
  },
};

export const categories: Record<AiLocale, Record<AiMemoryCategory, string>> = {
  he: {
    routine: 'שגרה',
    personal: 'אישי',
    preference: 'העדפה',
    temporary: 'זמני',
  },
  en: {
    routine: 'Routine',
    personal: 'Personal',
    preference: 'Preference',
    temporary: 'Temporary',
  },
};

export function MemoryAction({
  label,
  testID,
  onPress,
  disabled,
  tone,
  selected,
}: {
  label: string;
  testID: string;
  onPress: () => void;
  disabled: boolean;
  tone?: 'primary' | 'danger' | 'muted';
  selected?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{
        disabled,
        ...(selected !== undefined ? {selected} : {}),
      }}
      {...(selected !== undefined ? {'aria-pressed': selected} : {})}
      testID={testID}
      disabled={disabled}
      onPress={onPress}
      style={({pressed}) => [s.button, (pressed || disabled) && s.dim]}>
      <Text
        style={[
          s.action,
          tone === 'danger' && s.danger,
          tone === 'muted' && s.muted,
          selected !== undefined && s.chip,
          (tone === 'primary' || selected) && s.primary,
        ]}>
        {label}
      </Text>
    </Pressable>
  );
}

/** Protect against double taps before the shared storage state updates. */
export function useMemoryWrite({locale, runtime}: MemoryProps) {
  const writing = useRef(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const busy =
    !!runtime.snapshot.memoryBusy || runtime.snapshot.busy || pending;
  const write = async (request: () => Promise<void>) => {
    if (busy || writing.current) {
      return false;
    }
    writing.current = true;
    setPending(true);
    setFailed(false);
    try {
      await request();
      return true;
    } catch {
      setFailed(true);
      return false;
    } finally {
      writing.current = false;
      setPending(false);
    }
  };
  const error =
    failed && !runtime.snapshot.memoryError ? (
      <Text
        accessibilityRole="alert"
        style={[s.danger, locale === 'he' && s.rtl]}>
        {COPY[locale].failed}
      </Text>
    ) : null;
  return {busy, write, error, reset: () => setFailed(false)};
}

export function MemoryNoteEditor({
  locale,
  initial,
  busy,
  onCancel,
  onSave,
}: {
  locale: AiLocale;
  initial?: Draft;
  busy: boolean;
  onSave: (draft: Draft) => void;
  onCancel: () => void;
}) {
  const rtl = locale === 'he';
  const copy = COPY[locale];
  const [text, setText] = useState(initial?.text ?? '');
  const [category, setCategory] = useState<AiMemoryCategory>(
    initial?.category ?? 'personal',
  );
  const options = Object.keys(categories[locale]) as AiMemoryCategory[];
  const clean = text.replace(/[\n\r]+/g, ' ').trim();
  const valid = validNoteText(clean);
  const field = useRef<TextInput>(null);

  // A mobile browser can shrink its visual viewport after the initial focus.
  useEffect(() => {
    const editor = field.current;
    if (Platform.OS !== 'web' || !editor || !(editor instanceof HTMLElement)) {
      return;
    }
    const reveal = () =>
      requestAnimationFrame(() => {
        if (document.activeElement === editor) {
          editor.scrollIntoView({block: 'center'});
        }
      });
    reveal();
    window.addEventListener('resize', reveal);
    window.visualViewport?.addEventListener('resize', reveal);
    return () => {
      window.removeEventListener('resize', reveal);
      window.visualViewport?.removeEventListener('resize', reveal);
    };
  }, []);
  return (
    <View style={s.editor}>
      <View style={[s.options, rtl && s.reverse]}>
        {options.map(value => (
          <MemoryAction
            key={value}
            label={categories[locale][value]}
            testID={'ai-memory-category-' + value}
            selected={category === value}
            onPress={() => setCategory(value)}
            disabled={busy}
          />
        ))}
      </View>
      <TextInput
        ref={field}
        autoFocus
        testID="ai-memory-note-input"
        accessibilityLabel={copy.input}
        value={text}
        onChangeText={setText}
        editable={!busy}
        maxLength={MAX_MEMORY_NOTE_LENGTH}
        multiline
        importantForAutofill="no"
        autoComplete="off"
        placeholder={copy.example}
        placeholderTextColor={colors.muted}
        style={[s.input, rtl && s.rtl]}
      />
      {clean && !valid ? (
        <Text accessibilityRole="alert" style={[s.danger, rtl && s.rtl]}>
          {copy.invalid}
        </Text>
      ) : null}
      <View style={[s.options, rtl && s.reverse]}>
        <MemoryAction
          label={copy.save}
          testID="ai-memory-note-save"
          tone="primary"
          disabled={busy || !valid}
          onPress={() => {
            Keyboard.dismiss();
            onSave({
              ...(initial?.id ? {id: initial.id} : {}),
              text: clean,
              category,
            });
          }}
        />
        <MemoryAction
          label={copy.cancel}
          testID="ai-memory-note-cancel"
          disabled={busy}
          onPress={() => {
            Keyboard.dismiss();
            onCancel();
          }}
        />
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  editor: {marginTop: 8},
  rtl: {textAlign: 'right', writingDirection: 'rtl'},
  reverse: {flexDirection: 'row-reverse'},
  input: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: colors.teal,
    borderRadius: 12,
    padding: 10,
    fontSize: 16,
    color: colors.ink,
    lineHeight: 22,
    minHeight: 82,
    maxHeight: 138,
    textAlignVertical: 'top',
  },
  options: {flexDirection: 'row', flexWrap: 'wrap', columnGap: 4},
  button: {
    minHeight: 44,
    minWidth: 44,
    maxWidth: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  action: {
    color: colors.teal,
    fontSize: 13,
    lineHeight: 19,
    fontWeight: '600',
    paddingHorizontal: 6,
    textAlign: 'center',
  },
  chip: {
    borderRadius: 13,
    paddingVertical: 5,
    paddingHorizontal: 8,
    backgroundColor: colors.page,
  },
  primary: {
    backgroundColor: colors.teal,
    color: '#FFFFFF',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  dim: {opacity: 0.55},
  danger: {color: '#9F2D27', fontSize: 13, lineHeight: 19},
  muted: {color: colors.muted},
});
