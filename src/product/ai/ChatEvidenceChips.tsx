import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import type {AiLocale} from '../../modules/ai';
import {chatEvidence} from '../../services/personalChat/evidence';
import {chatStyles} from './ChatTheme';

/** How much recorded data an answer rests on. */
export function ChatEvidenceChips({
  checks,
  locale,
  index,
}: {
  checks: unknown;
  locale: AiLocale;
  index: number;
}) {
  const {s, colors} = useStyles();
  const evidence = chatEvidence(checks);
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
  return (
    <View testID={'ai-evidence-' + index} style={[s.row, he && s.reverse]}>
      <View style={[s.chip, he && s.reverse]}>
        <Icon name="database-check-outline" size={15} color={colors.muted} />
        <Text style={[s.text, he && s.rtl]}>{span + ' · ' + covered}</Text>
      </View>
      {quality === 'limited' ? (
        <View
          testID={`ai-evidence-${index}-low`}
          style={[s.chip, s.low, he && s.reverse]}>
          <Icon name="alert-circle-outline" size={15} color={colors.error} />
          <Text style={[s.text, s.lowText, he && s.rtl]}>
            {he ? 'ביטחון נמוך, מעט נתונים' : 'Low confidence, limited data'}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const useStyles = chatStyles(colors =>
  StyleSheet.create({
    row: {flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12},
    reverse: {flexDirection: 'row-reverse'},
    rtl: {writingDirection: 'rtl', textAlign: 'right'},
    chip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      minHeight: 28,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 14,
      backgroundColor: colors.soft,
    },
    low: {backgroundColor: colors.errorSoft},
    text: {flexShrink: 1, fontSize: 13, lineHeight: 18, color: colors.muted},
    lowText: {color: colors.error, fontWeight: '600'},
  }),
);
