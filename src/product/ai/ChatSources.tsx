import React, {useCallback, useMemo, useRef, useState} from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';
import type {AiLocale} from '../../modules/ai';
import {
  MAX_CHAT_ENDPOINTS,
  sanitizeChatEndpoints,
  type ChatEndpoint,
} from '../../services/personalChat/external';
import {ChatThemeProvider, chatStyles} from './ChatTheme';
import {RecommendationButton} from './RecommendationControls';

const COPY = {
  he: {
    title: 'מקורות לצ׳אט',
    web: 'חיפוש באינטרנט',
    search: 'לפני כל חיפוש תופיע השאילתה לאישור. רק היא תישלח לחיפוש.',
    sources: 'מקורות מידע נוספים',
    consent: 'השמירה מאפשרת לשרת של Shani לקרוא נתונים מהכתובות האלה לפי הצורך ולשתף את התוצאות עם ה־AI.',
    requirements: 'יש להוסיף רק כתובת HTTPS ציבורית שמחזירה JSON, בלי פרמטרים, מפתחות או פרטים אישיים.',
    add: 'הוספת מקור',
    remove: 'הסרה',
    name: 'שם המקור',
    url: 'כתובת המקור',
    invalid: 'בדקו שלכל מקור יש שם קצר וייחודי וכתובת ציבורית תקינה, ללא כפילויות.',
    failed: 'השמירה נכשלה. אפשר לנסות שוב.',
    save: 'שמירה',
    saving: 'שומר…',
    cancel: 'ביטול',
  },
  en: {
    title: 'Chat sources',
    web: 'Web search',
    search: 'Review each search query before sending it. Only the query is sent for search.',
    sources: 'Additional data sources',
    consent: 'Saving allows the Shani server to read these URLs when needed and share the results with the AI.',
    requirements: 'Only add public HTTPS URLs that return JSON. Omit query parameters, keys and personal details.',
    add: 'Add source',
    remove: 'Remove',
    name: 'Source name',
    url: 'Source URL',
    invalid: 'Check that each source has a short, unique name and a valid public URL. Remove any duplicates.',
    failed: 'Could not save. Please try again.',
    save: 'Save',
    saving: 'Saving…',
    cancel: 'Cancel',
  },
} as const;

interface ChatSourcesProps {
  readonly locale: AiLocale;
  readonly endpoints: readonly ChatEndpoint[];
  readonly webEnabled: boolean;
  readonly onSave: (endpoints: readonly ChatEndpoint[], webEnabled: boolean) => Promise<void>;
  readonly onClose: () => void;
}

interface SourceRowProps {
  readonly source: ChatEndpoint;
  readonly index: number;
  readonly locale: AiLocale;
  readonly busy: boolean;
  readonly onChange: (id: string, field: 'name' | 'url', value: string) => void;
  readonly onRemove: (id: string) => void;
}

/** Memoised so typing in one source leaves the others alone. */
const SourceRow = React.memo(function SourceRow({
  source,
  index,
  locale,
  busy,
  onChange,
  onRemove,
}: SourceRowProps) {
  const {s: styles, colors} = useStyles();
  const copy = COPY[locale];
  const rtl = locale === 'he';
  const align = rtl && styles.rtl;
  const label = `${copy.name} ${index + 1}`;
  return (
    <View style={styles.fields}>
      <View style={[styles.row, rtl && styles.reverse]}>
        <Text style={[styles.label, styles.grow, align]}>{label}</Text>
        <Pressable
          testID={`chat-source-remove-${index}`}
          accessibilityRole="button"
          accessibilityLabel={`${copy.remove} ${source.name || label}`}
          disabled={busy}
          style={styles.remove}
          onPress={() => onRemove(source.id)}>
          <Text style={styles.danger}>{copy.remove}</Text>
        </Pressable>
      </View>
      <TextInput
        testID={`chat-source-name-${index}`}
        accessibilityLabel={label}
        editable={!busy}
        autoCorrect={false}
        maxLength={50}
        placeholder={copy.name}
        placeholderTextColor={colors.muted}
        style={[styles.input, align]}
        value={source.name}
        onChangeText={value => onChange(source.id, 'name', value)}
      />
      <TextInput
        testID={`chat-source-url-${index}`}
        accessibilityLabel={`${copy.url} ${index + 1}`}
        editable={!busy}
        autoCapitalize="none"
        autoComplete="off"
        autoCorrect={false}
        keyboardType="url"
        placeholder="https://example.org/data.json"
        placeholderTextColor={colors.muted}
        style={[styles.input, styles.url]}
        value={source.url}
        onChangeText={value => onChange(source.id, 'url', value)}
      />
    </View>
  );
});

/** Opened beside the chat, not inside it, so it brings its own chat theme. */
export function ChatSources(props: ChatSourcesProps) {
  return (
    <ChatThemeProvider>
      <SourcesSheet {...props} />
    </ChatThemeProvider>
  );
}

function SourcesSheet({locale, endpoints, webEnabled, onSave, onClose}: ChatSourcesProps) {
  const {s: styles, colors} = useStyles();
  const copy = COPY[locale];
  const rtl = locale === 'he';
  const align = rtl && styles.rtl;
  const row = useMemo(() => [styles.row, rtl && styles.reverse], [styles, rtl]);
  const [drafts, setDrafts] = useState(endpoints);
  const [search, setSearch] = useState(webEnabled);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<'invalid' | 'failed'>();
  const saving = useRef(false);
  const scroll = useRef<ScrollView>(null);
  const adding = useRef(false);

  const update = useCallback(
    (next: (current: readonly ChatEndpoint[]) => readonly ChatEndpoint[]) => {
      setDrafts(next);
      setError(undefined);
    },
    [],
  );
  const change = useCallback(
    (id: string, field: 'name' | 'url', value: string) =>
      update(current => current.map(item => (item.id === id ? {...item, [field]: value} : item))),
    [update],
  );
  const remove = useCallback(
    (id: string) => update(current => current.filter(item => item.id !== id)),
    [update],
  );

  const add = () => {
    adding.current = true;
    const id = `source-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    update(current => [...current, {id, name: '', url: ''}]);
  };

  const save = async () => {
    if (saving.current) {
      return;
    }
    const valid = sanitizeChatEndpoints(drafts);
    if (valid.length !== drafts.length) {
      setError('invalid');
      return;
    }
    saving.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await onSave(valid, search);
    } catch {
      saving.current = false;
      setBusy(false);
      setError('failed');
      return;
    }
    onClose();
  };

  const close = () => {
    if (!saving.current) {
      onClose();
    }
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={close}>
      <SafeAreaProvider>
        <KeyboardAvoidingView
          style={styles.overlay}
          enabled={Platform.OS === 'ios'}
          behavior="padding">
          <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={close} />
          <SafeAreaView
            accessibilityViewIsModal
            onAccessibilityEscape={close}
            edges={['left', 'right', 'bottom']}
            style={styles.panel}>
            <Text style={[styles.title, align]} accessibilityRole="header">{copy.title}</Text>
            <ScrollView
              ref={scroll}
              style={styles.scroll}
              contentContainerStyle={styles.inner}
              keyboardShouldPersistTaps="handled"
              onContentSizeChange={() => {
                if (adding.current) {
                  adding.current = false;
                  scroll.current?.scrollToEnd({animated: true});
                }
              }}>
              <View style={row}>
                <View style={styles.grow}>
                  <Text style={[styles.heading, align]}>{copy.web}</Text>
                  <Text style={[styles.hint, align]}>{copy.search}</Text>
                </View>
                <Switch
                  testID="chat-sources-web"
                  accessibilityLabel={copy.web}
                  trackColor={{true: colors.teal, false: colors.border}}
                  disabled={busy}
                  value={search}
                  onValueChange={setSearch}
                />
              </View>
              <View style={styles.section}>
                <Text style={[styles.heading, align]}>{copy.sources}</Text>
                <Text style={[styles.hint, align]}>{copy.consent}</Text>
                {drafts.length > 0 ? <Text style={[styles.hint, align]}>{copy.requirements}</Text> : null}
              </View>
              {drafts.map((source, index) => (
                <SourceRow
                  key={source.id}
                  source={source}
                  index={index}
                  locale={locale}
                  busy={busy}
                  onChange={change}
                  onRemove={remove}
                />
              ))}
              {drafts.length < MAX_CHAT_ENDPOINTS ? (
                <RecommendationButton
                  label={copy.add}
                  secondary
                  testID="chat-source-add"
                  disabled={busy}
                  onPress={add}
                />
              ) : null}
            </ScrollView>
            {error ? (
              <Text accessibilityRole="alert" testID="chat-sources-error" style={[styles.danger, align]}>
                {copy[error]}
              </Text>
            ) : null}
            <View style={[row, styles.actions]}>
              <View style={styles.grow}>
                <RecommendationButton label={copy.cancel} testID="chat-sources-cancel" disabled={busy} secondary onPress={close} />
              </View>
              <View style={styles.grow}>
                <RecommendationButton label={busy ? copy.saving : copy.save} testID="chat-sources-save" disabled={busy} onPress={save} />
              </View>
            </View>
          </SafeAreaView>
        </KeyboardAvoidingView>
      </SafeAreaProvider>
    </Modal>
  );
}

const useStyles = chatStyles(colors =>
  StyleSheet.create({
    overlay: {flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlay},
    panel: {
      alignSelf: 'center',
      width: '100%',
      maxWidth: 540,
      maxHeight: '90%',
      paddingHorizontal: 18,
      backgroundColor: colors.surface,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
    },
    title: {color: colors.ink, fontSize: 21, fontWeight: '700', paddingVertical: 18},
    heading: {color: colors.ink, fontSize: 16, fontWeight: '700'},
    hint: {color: colors.muted, fontSize: 14, lineHeight: 21, marginTop: 5},
    scroll: {flexGrow: 0},
    inner: {gap: 14, paddingBottom: 12},
    section: {paddingTop: 14, borderTopWidth: 1, borderColor: colors.border},
    row: {flexDirection: 'row', alignItems: 'center', gap: 12},
    reverse: {flexDirection: 'row-reverse'},
    rtl: {textAlign: 'right', writingDirection: 'rtl'},
    grow: {flex: 1},
    fields: {backgroundColor: colors.soft, borderRadius: 16, paddingHorizontal: 12, paddingBottom: 4},
    label: {color: colors.ink, fontSize: 14, fontWeight: '600'},
    remove: {minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center'},
    input: {
      minHeight: 46,
      marginBottom: 10,
      paddingHorizontal: 12,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 12,
      color: colors.ink,
      backgroundColor: colors.surface,
      fontSize: 16,
    },
    url: {textAlign: 'left', writingDirection: 'ltr'},
    danger: {color: colors.error, fontSize: 14, lineHeight: 20},
    actions: {paddingTop: 8, paddingBottom: 14},
  }),
);
