import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import type {OvernightPattern, RecurringPatterns} from '../../modules/trends';
import type {DestinationLocale} from '../destinations';
import {ProductSection} from '../ui';
import {RECURRING_PATTERNS_COPY} from './recurringPatternsCopy';
import {WeekHourHeatGrid} from './WeekHourHeatGrid';

const TONES = {
  low: {background: '#FDF1F0', border: '#F3D3D1', mark: '#C33E46'},
  high: {background: '#F6F1FC', border: '#E2D6F3', mark: '#8E62C9'},
  overnight: {background: '#EEF5FC', border: '#D8E7F5', mark: '#2F78AE'},
  neutral: {background: '#F2F7F5', border: '#DFEAE4', mark: '#448A78'},
} as const;

interface Finding {
  readonly key: string;
  readonly tone: keyof typeof TONES;
  readonly sentence: string;
  readonly detail?: string;
  readonly basis?: string;
  /** Drawn as one dot per day, night or episode. */
  readonly share?: {readonly count: number; readonly total: number};
}

const buildFindings = (
  patterns: RecurringPatterns,
  overnight: OvernightPattern,
  locale: DestinationLocale,
): readonly Finding[] => {
  const copy = RECURRING_PATTERNS_COPY[locale];
  const {blocks, highAfterLow} = patterns;
  const findings: Finding[] = [];
  for (const kind of ['low', 'high'] as const) {
    for (const block of blocks) {
      if (block[kind].recurring) {
        const count = block[kind].episodeDays;
        findings.push({
          key: `${kind}-${block.startHour}`,
          tone: kind,
          sentence: copy.blockFinding(
            kind,
            block.startHour,
            block.endHour,
            count,
            block.coveredDays,
          ),
          basis: copy.blockBasis(kind),
          share: {count, total: block.coveredDays},
        });
      }
    }
  }
  const readyBlocks = blocks.filter(block => block.status === 'ready').length;
  if (readyBlocks === 0) {
    findings.push({
      key: 'blocks-not-enough-data',
      tone: 'neutral',
      sentence: copy.blocksShort(
        Math.max(...blocks.map(block => block.coveredDays)),
      ),
    });
  } else if (findings.length === 0) {
    findings.push({
      key: 'no-recurring',
      tone: 'neutral',
      sentence: copy.noRecurring,
      basis: copy.noRecurringBasis(readyBlocks),
    });
  }

  if (highAfterLow.status === 'ready') {
    findings.push({
      key: 'high-after-low',
      tone: 'high',
      sentence: copy.highAfterLow(
        highAfterLow.followedByHigh,
        highAfterLow.evaluatedLowEpisodes,
      ),
      ...(highAfterLow.medianPeakMgDl === undefined
        ? {}
        : {detail: copy.highAfterLowPeak(highAfterLow.medianPeakMgDl)}),
      basis: copy.highAfterLowBasis,
      share: {
        count: highAfterLow.followedByHigh,
        total: highAfterLow.evaluatedLowEpisodes,
      },
    });
  } else {
    findings.push({
      key: 'high-after-low-not-enough-data',
      tone: 'neutral',
      sentence: copy.highAfterLowShort(highAfterLow.evaluatedLowEpisodes),
    });
  }

  if (overnight.status === 'ready') {
    findings.push({
      key: 'overnight',
      tone: 'overnight',
      sentence: copy.overnight(overnight.roseNights, overnight.nights.length),
      detail: copy.overnightDelta(overnight.medianDeltaMgDl),
      basis: copy.overnightBasis,
      share: {count: overnight.roseNights, total: overnight.nights.length},
    });
  } else {
    findings.push({
      key: 'overnight-not-enough-data',
      tone: 'neutral',
      sentence: copy.overnightShort(overnight.nights.length),
    });
  }
  return findings;
};

const FindingCard = ({
  finding,
  rtl,
}: {
  readonly finding: Finding;
  readonly rtl: boolean;
}) => {
  const tone = TONES[finding.tone];
  const {share} = finding;
  return (
    <View
      style={[
        styles.finding,
        {backgroundColor: tone.background, borderColor: tone.border},
      ]}
      testID={`trends-pattern-${finding.key}`}>
      <Text style={[styles.sentence, rtl && styles.rtlText]}>
        {finding.sentence}
      </Text>
      {share ? (
        // The same numbers are in the sentence, so the dots stay silent.
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[styles.dots, rtl && styles.reverse]}>
          {Array.from({length: share.total}, (_, index) => (
            <View
              key={index}
              style={[
                styles.dot,
                {borderColor: tone.mark},
                index < share.count && {backgroundColor: tone.mark},
              ]}
            />
          ))}
        </View>
      ) : null}
      {finding.detail ? (
        <Text style={[styles.detail, rtl && styles.rtlText]}>
          {finding.detail}
        </Text>
      ) : null}
      {finding.basis ? (
        <Text style={[styles.basis, rtl && styles.rtlText]}>
          {finding.basis}
        </Text>
      ) : null}
    </View>
  );
};

export interface RecurringPatternsSectionProps {
  readonly locale: DestinationLocale;
  readonly patterns: RecurringPatterns;
  readonly overnight: OvernightPattern;
}

export const RecurringPatternsSection = ({
  locale,
  patterns,
  overnight,
}: RecurringPatternsSectionProps) => {
  const copy = RECURRING_PATTERNS_COPY[locale];
  const rtl = locale === 'he';
  const shortBlocks = patterns.blocks.filter(
    block => block.status !== 'ready',
  ).length;
  return (
    <View testID="trends-recurring-patterns">
      <ProductSection locale={locale} title={copy.title}>
        <Text style={[styles.intro, rtl && styles.rtlText]}>{copy.intro}</Text>
        <WeekHourHeatGrid
          locale={locale}
          weekdayHours={patterns.weekdayHours}
        />
        <View style={styles.findings}>
          {buildFindings(patterns, overnight, locale).map(finding => (
            <FindingCard key={finding.key} finding={finding} rtl={rtl} />
          ))}
        </View>
        {shortBlocks > 0 && shortBlocks < patterns.blocks.length ? (
          <Text style={[styles.footnote, rtl && styles.rtlText]}>
            {copy.someBlocksShort(shortBlocks)}
          </Text>
        ) : null}
        <Text style={[styles.footnote, rtl && styles.rtlText]}>
          {copy.boundary}
        </Text>
      </ProductSection>
    </View>
  );
};

const styles = StyleSheet.create({
  reverse: {flexDirection: 'row-reverse'},
  rtlText: {textAlign: 'right', writingDirection: 'rtl'},
  intro: {color: '#647785', fontSize: 13, lineHeight: 19, marginBottom: 10},
  findings: {gap: 10, marginTop: 12},
  finding: {borderRadius: 18, borderWidth: 1, padding: 15},
  sentence: {
    color: '#233D49',
    fontSize: 15,
    fontWeight: '700',
    lineHeight: 22,
  },
  dots: {flexDirection: 'row', flexWrap: 'wrap', gap: 5, marginTop: 10},
  dot: {borderRadius: 6, borderWidth: 1.5, height: 12, width: 12},
  detail: {color: '#344F62', fontSize: 13, lineHeight: 19, marginTop: 9},
  basis: {color: '#5C6E7B', fontSize: 12, lineHeight: 18, marginTop: 6},
  footnote: {color: '#647785', fontSize: 12, lineHeight: 18, marginTop: 10},
});
