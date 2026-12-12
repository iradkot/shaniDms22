import {
  formatNumberChangeHe,
  formatPercentChangeHe,
  formatSettingDiffEn,
  formatSettingDiffHe,
  formatSigned,
} from './comparisonFormatters';
import {
  hasCompleteBolusEvidenceInBothPeriods,
  hasEnoughCoverage,
} from './comparisonMetrics';
import {
  AgpComparisonEvidence,
  AgpComparisonInsight,
  AgpInsightConfidence,
  AgpSegmentComparison,
} from './types';

const MAX_PATTERN_INSIGHTS = 4;

export function analyzeAgpSegments(
  evidence: AgpComparisonEvidence,
): AgpComparisonInsight[] {
  return evidence.segments
    .filter(hasMeaningfulAgpChange)
    .slice(0, MAX_PATTERN_INSIGHTS)
    .map(segment => buildSegmentInsight(segment, evidence));
}

function hasMeaningfulAgpChange(segment: AgpSegmentComparison) {
  return (
    Math.abs(segment.deltas.tirPct ?? 0) >= 8 ||
    Math.abs(segment.deltas.averageBg ?? 0) >= 18 ||
    Math.abs(segment.deltas.lowPct ?? 0) >= 5 ||
    Math.abs(segment.deltas.variabilityBand ?? 0) >= 25
  );
}

function buildSegmentInsight(
  segment: AgpSegmentComparison,
  evidence: AgpComparisonEvidence,
): AgpComparisonInsight {
  const isHigher =
    (segment.deltas.averageBg ?? segment.deltas.medianBg ?? 0) > 0;
  const tirDelta = segment.deltas.tirPct;
  const avgDelta = segment.deltas.averageBg;
  const bandDelta = segment.deltas.variabilityBand;
  const lowDelta = segment.deltas.lowPct;
  const confidence = confidenceForSegment(segment, evidence);
  const settings = settingsContextForSegment(segment, evidence);

  const possibleDriversHe: string[] = [];
  const possibleDriversEn: string[] = [];
  const completeBolusEvidence = hasCompleteBolusEvidenceInBothPeriods(
    evidence.dataQuality,
  );

  if (segment.key === 'overnight' || segment.key === 'bedtime') {
    if (completeBolusEvidence) {
      possibleDriversHe.push('בזאל/יעד לילה שונים', 'תיקון מאוחר');
      possibleDriversEn.push(
        'Different overnight basal/target',
        'Late correction',
      );
    }
    possibleDriversHe.push('ספיגה מאוחרת מארוחת ערב');
    possibleDriversEn.push('Delayed dinner absorption');
  } else if (
    segment.key === 'breakfast' ||
    segment.key === 'midday' ||
    segment.key === 'evening'
  ) {
    if (completeBolusEvidence) {
      possibleDriversHe.push('תזמון בולוס', 'יחס פחמימות');
      possibleDriversEn.push('Bolus timing', 'Carb ratio');
    }
    possibleDriversHe.push('הערכת פחמימות או ספיגה ארוכה');
    possibleDriversEn.push('Carb estimate or prolonged absorption');
  } else {
    if (completeBolusEvidence) {
      possibleDriversHe.push('רגישות לאינסולין', 'תיקונים');
      possibleDriversEn.push('Insulin sensitivity', 'Corrections');
    }
    possibleDriversHe.push('שינוי פעילות/שגרה');
    possibleDriversEn.push('Activity/routine change');
  }

  if (completeBolusEvidence && !isHigher && (lowDelta ?? 0) > 3) {
    possibleDriversHe.unshift('יותר מדי אינסולין פעיל בחלון הזה');
    possibleDriversEn.unshift('More active insulin than needed in this window');
  }

  return {
    id: `agp-${segment.key}`,
    category:
      segment.key === 'overnight' || segment.key === 'bedtime'
        ? 'overnight'
        : segment.key === 'morning'
        ? 'morning'
        : 'agp_pattern',
    titleHe: `${segment.labelHe}: ${
      isHigher ? 'גבוה יותר' : 'נמוך יותר'
    } בתקופה הנוכחית`,
    titleEn: `${segment.labelEn}: ${
      isHigher ? 'higher' : 'lower'
    } in the current period`,
    whatChangedHe: [
      tirDelta != null
        ? `זמן בטווח ${formatPercentChangeHe(
            segment.previous.tirPct,
            segment.current.tirPct,
            tirDelta,
          )}`
        : null,
      avgDelta != null
        ? `ממוצע הסוכר ${formatNumberChangeHe(
            segment.previous.averageBg,
            segment.current.averageBg,
            avgDelta,
            'מ״ג/ד״ל',
          )}`
        : null,
      bandDelta != null
        ? `רוחב הפיזור ${formatNumberChangeHe(
            segment.previous.variabilityBand,
            segment.current.variabilityBand,
            bandDelta,
            'מ״ג/ד״ל',
          )}`
        : null,
    ]
      .filter(Boolean)
      .join(' · '),
    whatChangedEn: [
      tirDelta != null
        ? `TIR changed by ${formatSigned(tirDelta)} points`
        : null,
      avgDelta != null
        ? `Average glucose changed by ${formatSigned(avgDelta)} mg/dL`
        : null,
      bandDelta != null
        ? `P10-P90 spread changed by ${formatSigned(bandDelta)} mg/dL`
        : null,
    ]
      .filter(Boolean)
      .join(' · '),
    possibleDriversHe,
    possibleDriversEn,
    evidenceHe: [
      `נוכחי: ${formatStatsHe(segment.current)}`,
      `קודם: ${formatStatsHe(segment.previous)}`,
    ],
    evidenceEn: [
      `Current: ${formatStats(segment.current)}`,
      `Previous: ${formatStats(segment.previous)}`,
    ],
    ...(settings
      ? {settingsContextHe: settings.he, settingsContextEn: settings.en}
      : {}),
    confidence,
    segmentKey: segment.key,
  };
}

function confidenceForSegment(
  segment: AgpSegmentComparison,
  evidence: AgpComparisonEvidence,
): AgpInsightConfidence {
  const enoughSamples =
    segment.current.sampleCount >= 24 && segment.previous.sampleCount >= 24;
  const enoughCoverage = hasEnoughCoverage(evidence.dataQuality);
  if (enoughSamples && enoughCoverage && segment.significanceScore >= 45) {
    return 'high';
  }
  if (enoughSamples && segment.significanceScore >= 25) {
    return 'medium';
  }
  return 'low';
}

function settingsContextForSegment(
  segment: AgpSegmentComparison,
  evidence: AgpComparisonEvidence,
) {
  const diffs = evidence.settingsDiffs.filter(
    diff => diff.windowKey === segment.key,
  );
  if (!diffs.length) {
    return null;
  }

  const visible = diffs.slice(0, 3);
  return {
    he: visible.map(formatSettingDiffHe).join(' · '),
    en: visible.map(formatSettingDiffEn).join(' · '),
  };
}

function formatStats(stats: AgpSegmentComparison['current']) {
  return [
    stats.tirPct != null ? `TIR ${stats.tirPct.toFixed(0)}%` : null,
    stats.averageBg != null ? `avg ${stats.averageBg.toFixed(0)}` : null,
    stats.medianBg != null ? `median ${stats.medianBg.toFixed(0)}` : null,
    `${stats.sampleCount} samples`,
  ]
    .filter(Boolean)
    .join(', ');
}

function formatStatsHe(stats: AgpSegmentComparison['current']) {
  return [
    stats.tirPct != null ? `זמן בטווח ${stats.tirPct.toFixed(0)}%` : null,
    stats.averageBg != null ? `ממוצע ${stats.averageBg.toFixed(0)}` : null,
    stats.medianBg != null ? `חציון ${stats.medianBg.toFixed(0)}` : null,
    `${stats.sampleCount} קריאות`,
  ]
    .filter(Boolean)
    .join(', ');
}
