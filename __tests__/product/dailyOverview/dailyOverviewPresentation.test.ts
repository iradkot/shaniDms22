import {
  formatBasalCoverage,
  formatDailyPeriodLabel,
  formatDailyWindow,
  formatInsulinChange,
  formatInsulinUnits,
  recordedInsulinDisplay,
} from 'app/product/dailyOverview/dailyOverviewPresentation';

describe('insulin presentation', () => {
  it('uses the same precision for doses and signed comparisons', () => {
    expect(formatInsulinUnits(20.25)).toBe('20.25 U');
    expect(formatInsulinChange(1.1)).toBe('+1.1 U');
    expect(formatInsulinChange(-1.1)).toBe('−1.1 U');
    expect(formatInsulinChange(-0.004)).toBe('0 U');
  });
});

describe('daily period labels', () => {
  it('labels a complete historical day through24:00, not the next day00:00', () => {
    const period = {
      startMs: new Date(2026, 8, 27).getTime(),
      endMs: new Date(2026, 8, 28).getTime(),
    };
    expect(formatDailyPeriodLabel(period, 'Selected day')).toBe(
      'Selected day · 27/9 · 00:00–24:00',
    );
  });
  it('keeps an empty midnight window distinct from a completed day', () => {
    const startMs = new Date(2026, 8, 28).getTime();
    expect(formatDailyWindow({startMs, endMs: startMs})).toBe('00:00–00:00');
  });
});

describe('daily insulin display', () => {
  it('does not round partial coverage up to a full day', () => {
    expect(formatBasalCoverage(6.51)).toBe('6.51%');
    expect(formatBasalCoverage(99.999)).toBe('<100%');
    expect(formatBasalCoverage(100)).toBe('100%');
  });

  it('selects complete records before estimates and uses one basis for the split', () => {
    const doses = {
      basalUnits: 0.1,
      bolusUnits: 20.25,
      estimatedBasalUnits: 12.5,
      estimatedTotalUnits: 32.75,
    };
    expect(
      recordedInsulinDisplay({...doses, quality: 'available'}),
    ).toMatchObject({
      primary: {id: 'total', value: 20.35},
      split: {basalUnits: 0.1, bolusUnits: 20.25},
      showEstimatedBasal: false,
    });
    expect(
      recordedInsulinDisplay({
        ...doses,
        quality: 'partial',
        basalCoveragePercent: 6.51,
      }),
    ).toMatchObject({
      primary: {id: 'estimated-total', value: 32.75},
      split: {basalUnits: 12.5, bolusUnits: 20.25},
      subtotal: 20.35,
      basalCoveragePercent: 6.51,
      showEstimatedBasal: true,
    });
  });

  it('allows an explicit zero basal estimate without inferring bolus, total or split', () => {
    expect(
      recordedInsulinDisplay({quality: 'partial', estimatedBasalUnits: 0}),
    ).toMatchObject({
      primary: {id: 'estimated-basal', value: 0},
      displayedBasal: 0,
      bolus: undefined,
      hasTotal: false,
      split: undefined,
      basalPercent: undefined,
      bolusPercent: undefined,
    });
  });

  it('keeps recorded temp basal in a partial subtotal alongside an explicit estimate', () => {
    expect(
      recordedInsulinDisplay({
        quality: 'partial',
        basalUnits: 1.8,
        bolusUnits: 2,
        basalCoveragePercent: 33,
        estimatedBasalUnits: 3.8,
        estimatedTotalUnits: 5.8,
      }),
    ).toMatchObject({
      basal: 1.8,
      bolus: 2,
      subtotal: 3.8,
      total: undefined,
      estimatedBasal: 3.8,
      estimatedTotal: 5.8,
      basalCoveragePercent: 33,
    });
  });

  it('rejects malformed estimates and overflowing recorded totals without hiding bolus', () => {
    expect(
      recordedInsulinDisplay({
        quality: 'partial',
        basalUnits: 1,
        bolusUnits: 2,
        estimatedBasalUnits: 3,
        estimatedTotalUnits: 99,
      }),
    ).toMatchObject({subtotal: 3, estimatedTotal: undefined});
    expect(
      recordedInsulinDisplay({
        quality: 'available',
        basalUnits: 1e308,
        bolusUnits: 1e308,
      }),
    ).toMatchObject({total: undefined, subtotal: undefined, bolus: 1e308});
  });
});
