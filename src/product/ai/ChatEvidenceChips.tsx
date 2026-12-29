import React, {useMemo} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import type {AiLocale} from '../../modules/ai';
import {chatEvidence} from '../../services/personalChat/evidence';
import {chatStyles} from './ChatTheme';

/** How much recorded data an answer rests on. */
export const ChatEvidenceChips = React.memo(function ChatEvidenceChips({
  checks,
  locale,
  index,
}: {
  checks: unknown;
  locale: AiLocale;
  index: number;
}) {
  const {s, colors} = useStyles();
  const evidence = useMemo(() => chatEvidence(checks), [checks]);
  if (!evidence) {
    return null;
  }
  const {days, coveragePercent, quality} = evidence;
  const he = locale === 'he';
  const covered =
    coveragePercent === undefined
      ? he
        ? 'אין נתוני חיישן'
        : 'No sensor data'
      : // Never round partial coverage up to complete.
        Math.floor(coveragePercent) +
        (he ? '% כיסוי חיישן' : '% sensor coverage');
  const span = he
    ? days === 1
      ? 'יום אחד'
      : days === 2
      ? 'יומיים'
      : days + ' ימים'
    : days + (days === 1 ? ' day' : ' days');
  const summary = span + ' · ' + covered;
  const warning =
    quality === 'limited'
      ? he
        ? 'ביטחון נמוך, מעט נתונים'
        : 'Low confidence, limited data'
      : undefined;
  return (
    <View
      testID={'ai-evidence-' + index}
      accessible
      accessibilityRole="text"
      accessibilityLabel={warning ? summary + '. ' + warning : summary}
      style={[s.row, he && s.reverse]}>
      <View style={[s.chip, he && s.reverse]}>
        <Icon name="database-check-outline" size={14} color={colors.muted} />
        <Text style={[s.text, he && s.rtl]}>{summary}</Text>
      </View>
      {warning ? (
        <View
          testID={`ai-evidence-${index}-low`}
          style={[s.chip, s.low, he && s.reverse]}>
          <Icon name="alert-circle-outline" size={14} color={colors.error} />
          <Text style={[s.text, s.lowText, he && s.rtl]}>{warning}</Text>
        </View>
      ) : null}
    </View>
  );
});

const useStyles = chatStyles(colors =>
  StyleSheet.create({
    row: {flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10},
    reverse: {flexDirection: 'row-reverse'},
    rtl: {writingDirection: 'rtl', textAlign: 'right'},
    chip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      minHeight: 28,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 14,
      backgroundColor: colors.soft,
    },
    low: {
      backgroundColor: colors.errorSoft,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.error,
    },
    text: {flexShrink: 1, fontSize: 13, lineHeight: 18, color: colors.muted},
    lowText: {color: colors.error, fontWeight: '600'},
  }),
);
