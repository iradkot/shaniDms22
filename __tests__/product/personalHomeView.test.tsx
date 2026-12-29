import React from 'react';
import {Pressable, Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {
  buildDailyInsulinComparison,
  getDailyInsulinComparisonWindows,
  type DailyOverviewPeriod,
  type DailyInsulinSourceSummary,
  type DailyInsulinComparisonRequest,
  type DailyInsulinSummary,
} from 'app/modules/dailyOverview';
import {
  PersonalHomeView,
  type PersonalHomeViewProps,
} from 'app/product/home/PersonalHomeView';
import {DailyInsulinCard} from 'app/product/dailyOverview/DailyInsulinCard';
import {DailyRangeCard} from 'app/product/dailyOverview/DailyRangeCard';
import {GlucoseMiniChart, HomeWidget} from 'app/product/home/HomeWidgets';
import {HOME_SECTIONS, type HomeSectionId} from 'app/product/home/homeLayout';
import type {HomeWeeklyInsulinDay} from 'app/product/home/homeData';
import {ReorderList} from 'app/product/ui/reorder';
import {
  DEFAULT_HOME_PREFERENCES,
  type StoredHomePreferences,
} from 'app/product/personalization';

const now = () => new Date(2026, 8, 8, 16).getTime();
const thresholds = {
  veryLowMaxMgDl: 54,
  targetMinMgDl: 70,
  targetMaxMgDl: 180,
  highMaxMgDl: 250,
};
const visibleDefaults = [
  'glucose-graph',
  'daily-overview',
  'weekly-glucose',
  'chat',
];

function deferred() {
  let resolve!: () => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return {promise, resolve, reject};
}

describe('Personal Home editor', () => {
  let tree: renderer.ReactTestRenderer | undefined;
  let props: PersonalHomeViewProps;

  const mount = async (overrides: Partial<PersonalHomeViewProps> = {}) => {
    props = {
      locale: 'he',
      scopeKey: 'account-one:workspace-one:phone',
      value: DEFAULT_HOME_PREFERENCES,
      hydrated: true,
      sources: {
        dailyOverview: {
          loadDailyOverview: jest.fn(async (period: DailyOverviewPeriod) => ({
            glucoseSamples: Array.from({length: 48}, (_, index) => ({
              timestampMs: period.startMs + index * 30 * 60_000,
              valueMgDl: 100 + index,
            })),
            insulinSummary: {
              quality: 'available' as const,
              basalUnits: 8,
              bolusUnits: 4,
            },
          })),
        },
      },
      thresholds,
      onSave: jest.fn(async () => undefined),
      onOpenWidget: jest.fn(),
      modules: <Text testID="all-tools-content">All tools catalogue</Text>,
      now,
      ...overrides,
    };
    await act(async () => {
      tree = renderer.create(<PersonalHomeView {...props} />);
    });
  };
  const rerender = async (overrides: Partial<PersonalHomeViewProps>) => {
    props = {...props, ...overrides};
    await act(async () => tree!.update(<PersonalHomeView {...props} />));
  };
  const button = (testID: string) => {
    const match = tree!.root
      .findAllByProps({testID})
      .find(node => node.type === Pressable);
    if (!match) {
      throw new Error(`Missing Home button: ${testID}`);
    }
    return match;
  };
  const press = async (testID: string) => {
    const control = button(testID);
    expect(control.props.disabled).not.toBe(true);
    await act(async () => {
      await control.props.onPress();
    });
  };
  const widgetIds = (): HomeSectionId[] =>
    tree!.root.findAllByType(HomeWidget).map(node => node.props.id);
  const has = (testID: string) =>
    tree!.root.findAllByProps({testID}).length > 0;
  const graphHours = () => tree!.root.findByType(GlucoseMiniChart).props.hours;
  const insulinCard = () => tree!.root.findByType(DailyInsulinCard);
  const insulinValue = (id: string) =>
    insulinCard()
      .findAllByProps({testID: `daily-overview-insulin-${id}`})
      .find(node => node.type === Text)?.props.children;
  const comparisonValues = (mode: 'yesterday' | 'week') =>
    insulinCard()
      .findByProps({testID: `daily-overview-comparison-${mode}`})
      .findAllByType(Text)
      .map(node => node.props.children);
  const insulinText = () =>
    insulinCard()
      .findAllByType(Text)
      .map(node => node.props.children)
      .flat(Infinity)
      .join(' ');

  afterEach(() => {
    act(() => tree?.unmount());
    tree = undefined;
    jest.restoreAllMocks();
  });

  it('shows the time-weighted daily target and coverage for the same personal range', async () => {
    await mount({
      now: () => new Date(2026, 8, 8, 0, 10).getTime(),
      thresholds: {...thresholds, targetMaxMgDl: 140},
      value: {...DEFAULT_HOME_PREFERENCES, hiddenWidgets: []},
      sources: {
        dailyOverview: {
          loadDailyOverview: async ({startMs}) => ({
            glucoseFreshness: {kind: 'stale', fetchedAtMs: startMs + 2 * 60000},
            glucoseSamples: [
              {timestampMs: startMs, valueMgDl: 100},
              {timestampMs: startMs + 60_000, valueMgDl: 150},
            ],
            insulinSummary: {quality: 'unavailable'},
          }),
        },
      },
    });
    const text = tree!.root
      .findByProps({testID: 'home-widget-daily-overview'})
      .findAllByType(Text)
      .map(node => node.props.children)
      .flat(Infinity)
      .join('');
    expect(text).toContain('70–140 mg/dL');
    expect(text).toContain('16.67%');
    expect(text).toContain('60%');
    for (const id of ['glucose-graph', 'daily-overview']) {
      const note = tree!.root
        .findByProps({testID: `home-widget-${id}`})
        .findByProps({testID: 'daily-overview-glucose-freshness'});
      expect(note.props.accessibilityLabel).toContain('סוכר שמור');
      expect(note.props.accessibilityLabel).toContain('8/9 00:02');
    }
    expect(insulinText()).not.toContain('סוכר שמור');
  });

  it('shows recorded daily bolus when basal delivery is incomplete', async () => {
    await mount({
      sources: {
        dailyOverview: {
          loadDailyOverview: async () => ({
            glucoseSamples: [],
            insulinSummary: {
              quality: 'partial',
              bolusUnits: 8.2,
              basalCoveredMs: 0,
              basalCoveragePercent: 0,
            },
          }),
        },
      },
    });
    const text = insulinText();
    expect(text).toContain('8.2');
    expect(text).toContain('בולוס מתועד');
    expect(text).not.toContain('הנתונים אינם זמינים כרגע');
  });

  it('shows the standalone basal estimate once without implying a daily total', async () => {
    await mount({
      sources: {
        dailyOverview: {
          loadDailyOverview: async () => ({
            glucoseSamples: [],
            insulinSummary: {
              quality: 'partial',
              estimatedBasalUnits: 12.5,
              basalCoveredMs: 0,
              basalCoveragePercent: 0,
            },
          }),
        },
      },
    });
    expect(insulinValue('estimated-basal')).toBe('12.5 U');
    expect(insulinValue('estimated-total')).toBeUndefined();
    expect(insulinText()).toContain('בזאל משוער');
    expect(insulinText().match(/12\.5 U/g)).toHaveLength(1);
    await press('daily-overview-insulin-details');
    expect(insulinValue('unavailable-total')).toBe('—');
  });

  it.each<{
    summary: DailyInsulinSourceSummary;
    primary: string;
    expected: string;
    total: boolean;
  }>([
    {
      summary: {quality: 'available', basalUnits: 8, bolusUnits: 4},
      primary: 'total',
      expected: '12 U',
      total: true,
    },
    {
      summary: {
        quality: 'available',
        basalUnits: 8,
        bolusUnits: 4,
        estimatedBasalUnits: 10,
        estimatedTotalUnits: 14,
      },
      primary: 'total',
      expected: '12 U',
      total: true,
    },
    {
      summary: {
        quality: 'partial',
        bolusUnits: 0,
        basalCoveredMs: 0,
        basalCoveragePercent: 0,
      },
      primary: 'recorded-bolus',
      expected: '0 U',
      total: false,
    },
    {
      summary: {
        quality: 'partial',
        basalUnits: 1.3,
        bolusUnits: 4,
        basalCoveredMs: 7_200_000,
        basalCoveragePercent: 40,
      },
      primary: 'recorded-subtotal',
      expected: '5.3 U',
      total: false,
    },
    {
      summary: {
        quality: 'partial',
        basalUnits: 1.3,
        basalCoveredMs: 7_200_000,
        basalCoveragePercent: 40,
      },
      primary: 'basal',
      expected: '1.3 U',
      total: false,
    },
    {
      summary: {
        quality: 'available',
        basalUnits: 100,
        bolusUnits: 4,
        basalEstimated: true,
      },
      primary: 'recorded-bolus',
      expected: '4 U',
      total: false,
    },
  ])(
    'preserves recorded amounts and complete-total boundaries: $summary',
    async ({summary, primary, expected, total}) => {
      await mount({
        sources: {
          dailyOverview: {
            loadDailyOverview: async () => ({
              glucoseSamples: [],
              insulinSummary: summary,
            }),
          },
        },
      });
      expect(insulinValue(primary)).toBe(expected);
      expect(has('daily-overview-insulin-total')).toBe(total);
      if (summary.quality === 'partial' && summary.basalUnits !== undefined) {
        expect(insulinText()).toContain('1.3 U');
        expect(insulinText()).toContain('40');
        expect(insulinText()).toContain(
          summary.bolusUnits === undefined ? 'בזאל מתועד' : 'סכום חלקי מתועד',
        );
      }
      if (summary.quality === 'available' && summary.basalEstimated) {
        expect(insulinText()).not.toContain('100 U');
      }
    },
  );

  it('shows yesterday and the seven-day mean for matching recorded bolus hours', async () => {
    const compare = jest.fn(async (request: DailyInsulinComparisonRequest) =>
      buildDailyInsulinComparison(
        getDailyInsulinComparisonWindows(request),
        Array.from({length: 7}, (_, index) => ({
          quality: 'partial' as const,
          bolusUnits: index === 0 ? 6 : 7.4,
          basalCoveredMs: 0,
          basalCoveragePercent: 0,
        })),
      ),
    );
    await mount({
      sources: {
        dailyOverview: {
          loadDailyOverview: async () => ({
            glucoseSamples: [],
            insulinSummary: {
              quality: 'partial',
              bolusUnits: 8,
              basalCoveredMs: 0,
              basalCoveragePercent: 0,
            },
          }),
          loadDailyInsulinComparison: compare,
        },
      },
    });
    expect(compare).toHaveBeenCalledWith({
      period: {
        startMs: new Date(2026, 8, 8).getTime(),
        endMs: new Date(2026, 8, 9).getTime(),
      },
      asOfMs: now(),
    });
    await press('daily-overview-insulin-details');
    expect(comparisonValues('yesterday')).toContain('6 U');
    expect(insulinValue('delta')).toBe('+2 U');
    expect(
      comparisonValues('yesterday').filter(value => value === '00:00–16:00'),
    ).toHaveLength(2);
    await press('daily-overview-compare-week');
    expect(comparisonValues('week')).toContain('7.2 U');
    expect(insulinValue('delta')).toBe('+0.8 U');
    expect(
      comparisonValues('week').filter(value => value === '00:00–16:00'),
    ).toHaveLength(2);
  });

  it('keeps today visible when comparison history fails', async () => {
    await mount({
      sources: {
        dailyOverview: {
          loadDailyOverview: async () => ({
            glucoseSamples: [],
            insulinSummary: {
              quality: 'partial',
              bolusUnits: 8,
              basalCoveredMs: 0,
              basalCoveragePercent: 0,
            },
          }),
          loadDailyInsulinComparison: async () => {
            throw new Error('History offline');
          },
        },
      },
    });
    await press('daily-overview-insulin-details');
    expect(insulinValue('recorded-bolus')).toBe('8 U');
    expect(insulinText()).toContain('אין נתוני אינסולין זמינים להשוואה הזאת.');
    expect(insulinText()).not.toContain('הנתונים אינם זמינים כרגע');
  });

  it.each([false, true])(
    'keeps temp basal in home daily totals and comparisons with estimate=%s',
    async estimated => {
      const summary = {
        quality: 'partial' as const,
        basalUnits: 1.8,
        bolusUnits: 2,
        basalCoveredMs: 3_600_000,
        basalCoveragePercent: 33,
        ...(estimated
          ? {estimatedBasalUnits: 3.8, estimatedTotalUnits: 5.8}
          : {}),
      };
      const previous = {
        ...summary,
        basalUnits: 1,
        ...(estimated ? {estimatedBasalUnits: 3, estimatedTotalUnits: 5} : {}),
      };
      await mount({
        sources: {
          dailyOverview: {
            loadDailyOverview: async () => ({
              glucoseSamples: [],
              insulinSummary: summary,
            }),
            loadDailyInsulinComparison: async request =>
              buildDailyInsulinComparison(
                getDailyInsulinComparisonWindows(request),
                Array.from({length: 7}, () => previous),
              ),
          },
        },
      });
      expect(
        insulinValue(estimated ? 'estimated-total' : 'recorded-subtotal'),
      ).toBe(estimated ? '5.8 U' : '3.8 U');
      await press('daily-overview-insulin-details');
      expect(comparisonValues('yesterday')).toContain(
        estimated ? '5 U' : '2 U',
      );
      expect(insulinValue('delta')).toBe(estimated ? '+0.8 U' : '0 U');
      await press('daily-overview-compare-week');
      expect(insulinValue('delta')).toBe(estimated ? '+0.8 U' : '0 U');
      expect(insulinText()).toContain(estimated ? 'סה״כ משוער' : 'בולוס מתועד');
      expect(insulinText()).toContain('1.8 U');
      expect(insulinText()).toContain('33');
      if (estimated) {
        expect(insulinText()).toContain('בזאל משוער');
        expect(insulinText()).toContain('3.8 U');
        expect(insulinValue('estimated-basal')).toBe('3.8 U');
        expect(insulinValue('detail-basal')).toBe('1.8 U');
      }
    },
  );

  it('replaces both legacy sections with one customizable overview using the same daily read', async () => {
    await mount({
      value: {
        ...DEFAULT_HOME_PREFERENCES,
        widgetOrder: [
          'daily-insulin',
          'glucose-graph',
          'chat',
          'time-in-range',
          'weekly-glucose',
          'weekly-insulin',
        ],
        hiddenWidgets: ['weekly-insulin'],
      },
      dailyPreferences: {
        schemaVersion: 1,
        rangeStyle: 'bar',
        cardOrder: ['insulin', 'ranges', 'mean', 'glucose', 'coverage'],
      },
    });
    expect(widgetIds()).toEqual([
      'daily-overview',
      'glucose-graph',
      'chat',
      'weekly-glucose',
    ]);
    expect(has('home-widget-time-in-range')).toBe(false);
    expect(has('home-widget-daily-insulin')).toBe(false);
    expect(has('daily-overview-range-visual-bar')).toBe(true);
    expect(
      tree!.root
        .findAll(
          node =>
            node.type === DailyInsulinCard || node.type === DailyRangeCard,
        )
        .map(node => node.type),
    ).toEqual([DailyInsulinCard, DailyRangeCard]);
    expect(has('daily-overview-glucose-metrics')).toBe(true);
    expect(has('daily-overview-coverage')).toBe(true);
    expect(
      props.sources.dailyOverview!.loadDailyOverview,
    ).toHaveBeenCalledTimes(1);
    await press('daily-overview-range-details');
    expect(has('daily-overview-sheet')).toBe(true);
    await press('daily-overview-close');
    expect(props.onOpenWidget).not.toHaveBeenCalled();
    await press('home-open-daily-overview');
    expect(props.onOpenWidget).toHaveBeenCalledWith('daily-overview');
    await press('home-customize');
    expect(has('home-toggle-time-in-range')).toBe(false);
    expect(has('home-toggle-daily-insulin')).toBe(false);
    await press('home-toggle-daily-overview');
    expect(widgetIds()).not.toContain('daily-overview');
    await press('home-save');
    expect(props.onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        hiddenWidgets: expect.arrayContaining([
          'daily-insulin',
          'time-in-range',
        ]),
      }),
    );
  });

  it('adds every widget, supports an empty design, and cancels without saving', async () => {
    await mount();
    expect(widgetIds()).toEqual(visibleDefaults);
    await press('home-customize');
    await press('home-toggle-weekly-insulin');
    expect(widgetIds()).toEqual(HOME_SECTIONS);
    for (const id of HOME_SECTIONS) {
      expect(button(`home-toggle-${id}`).props.accessibilityState.checked).toBe(
        true,
      );
      await press(`home-toggle-${id}`);
    }
    expect(widgetIds()).toEqual([]);
    expect(tree!.root.findAllByType(ReorderList)).toHaveLength(0);
    for (const id of HOME_SECTIONS) {
      expect(button(`home-toggle-${id}`).props.accessibilityState.checked).toBe(
        false,
      );
    }
    expect(button('home-save').props.disabled).toBe(false);
    await press('home-cancel');
    expect(widgetIds()).toEqual(visibleDefaults);
    expect(has('home-editor')).toBe(false);
    expect(props.onSave).not.toHaveBeenCalled();
  });

  it('updates the actual graph and rendered widget order live, then saves that design', async () => {
    await mount();
    const load = props.sources.dailyOverview!.loadDailyOverview;
    const loadsBeforeEditing = jest.mocked(load).mock.calls.length;
    expect(graphHours()).toBe(6);
    await press('home-customize');
    await press('home-window-12');
    expect(graphHours()).toBe(12);
    const order = ['chat', 'weekly-glucose', 'daily-overview', 'glucose-graph'];
    await act(async () => {
      tree!.root.findByType(ReorderList).props.onReorder(order);
    });
    expect(widgetIds()).toEqual(order);
    expect(
      tree!.root.findAllByType(HomeWidget).every(node => node.props.preview),
    ).toBe(true);
    expect(has('home-open-chat')).toBe(false);
    expect(jest.mocked(load).mock.calls).toHaveLength(loadsBeforeEditing);
    expect(props.onSave).not.toHaveBeenCalled();
    await press('home-save');
    expect(props.onSave).toHaveBeenCalledWith({
      ...DEFAULT_HOME_PREFERENCES,
      glucoseWindowHours: 12,
      widgetOrder: [
        'chat',
        'weekly-glucose',
        'daily-insulin',
        'glucose-graph',
        'time-in-range',
        'weekly-insulin',
      ],
    });
    expect(widgetIds()).toEqual(order);
    expect(graphHours()).toBe(12);
    expect(has('home-saved')).toBe(true);
    expect(has('home-editor')).toBe(false);
    await press('home-open-chat');
    expect(props.onOpenWidget).toHaveBeenCalledWith('chat');
  });

  it('shows the weekly review with the weekly card and hands its question to chat', async () => {
    const recentStart = new Date(2026, 8, 1).getTime();
    const onAskChat = jest.fn();
    const trends = {
      loadGlucoseSamples: jest.fn(async (period: DailyOverviewPeriod) =>
        Array.from(
          {length: Math.floor((period.endMs - period.startMs) / 300_000)},
          (_, index) => {
            const timestampMs = period.startMs + index * 300_000;
            const high =
              timestampMs >= recentStart &&
              new Date(timestampMs).getHours() === 14;
            return {timestampMs, valueMgDl: high ? 220 : 120};
          },
        ),
      ),
    };
    await mount({onAskChat, sources: {trends}});
    expect(widgetIds()).toEqual(visibleDefaults);
    expect(has('weekly-review-card')).toBe(true);
    await press('weekly-review-ask');
    expect(onAskChat).toHaveBeenCalledWith(
      expect.stringContaining('12:00–18:00'),
    );
    await press('home-customize');
    expect(has('weekly-review-ask')).toBe(false);
    await press('home-toggle-weekly-glucose');
    expect(has('weekly-review-card')).toBe(false);
    await press('home-cancel');
    // Without prefill support the same button simply opens chat.
    act(() => tree?.unmount());
    await mount({sources: {trends}});
    await press('weekly-review-ask');
    expect(props.onOpenWidget).toHaveBeenCalledWith('chat');
  });

  it('resets only the draft and cancel restores the saved arrangement', async () => {
    const custom: StoredHomePreferences = {
      ...DEFAULT_HOME_PREFERENCES,
      hiddenWidgets: ['time-in-range', 'daily-insulin', 'weekly-insulin'],
      widgetOrder: [
        'chat',
        'weekly-glucose',
        'glucose-graph',
        'time-in-range',
        'daily-insulin',
        'weekly-insulin',
      ],
      glucoseWindowHours: 'full-day',
    };
    await mount({value: custom});
    expect(widgetIds()).toEqual(['chat', 'weekly-glucose', 'glucose-graph']);
    await press('home-customize');
    await press('home-reset');
    expect(widgetIds()).toEqual(visibleDefaults);
    expect(graphHours()).toBe(6);
    expect(props.onSave).not.toHaveBeenCalled();
    await press('home-cancel');
    expect(widgetIds()).toEqual(['chat', 'weekly-glucose', 'glucose-graph']);
    expect(graphHours()).toBe('full-day');
    await press('home-customize');
    await press('home-reset');
    await press('home-save');
    expect(props.onSave).toHaveBeenCalledWith(DEFAULT_HOME_PREFERENCES);
  });

  it('retains a failed design for retry and disables conflicting controls during persistence', async () => {
    const first = deferred();
    const retry = deferred();
    const onSave = jest
      .fn()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => retry.promise);
    await mount({onSave});
    await press('home-customize');
    await press('home-window-12');
    let pending!: Promise<void>;
    act(() => {
      pending = button('home-save').props.onPress();
    });
    for (const id of [
      'home-save',
      'home-cancel',
      'home-reset',
      'home-window-6',
      'home-mode-modules',
      'home-toggle-chat',
      'home-tab-modules',
    ]) {
      expect(button(id).props.disabled).toBe(true);
    }
    expect(button('home-save').props.accessibilityState.busy).toBe(true);
    expect(tree!.root.findByType(ReorderList).props.disabled).toBe(true);
    // A duplicate native event also cannot start a second write.
    await act(async () => button('home-save').props.onPress());
    expect(onSave).toHaveBeenCalledTimes(1);
    await act(async () => {
      first.reject(new Error('Local storage full'));
      await pending;
    });
    expect(has('home-save-error')).toBe(true);
    expect(has('home-saved')).toBe(false);
    expect(graphHours()).toBe(12);
    expect(button('home-save').props.disabled).toBe(false);
    act(() => {
      pending = button('home-save').props.onPress();
    });
    expect(has('home-save-error')).toBe(false);
    await act(async () => {
      retry.resolve();
      await pending;
    });
    expect(onSave).toHaveBeenCalledTimes(2);
    expect(onSave.mock.calls[1]![0]).toEqual(onSave.mock.calls[0]![0]);
    expect(has('home-editor')).toBe(false);
    expect(has('home-saved')).toBe(true);
    expect(graphHours()).toBe(12);
  });

  it('keeps an open draft stable when preferences arrive, and cancel reveals the latest saved value', async () => {
    await mount();
    await press('home-customize');
    await press('home-window-12');
    await press('home-toggle-chat');
    const incoming = {
      ...DEFAULT_HOME_PREFERENCES,
      glucoseWindowHours: 'full-day',
    } as const;
    await rerender({value: incoming});
    expect(graphHours()).toBe(12);
    expect(widgetIds()).not.toContain('chat');
    await press('home-cancel');
    expect(graphHours()).toBe('full-day');
    expect(widgetIds()).toContain('chat');
    expect(props.onSave).not.toHaveBeenCalled();
  });

  it('drops an old account editor during a pending save and ignores its later completion', async () => {
    const oldWrite = deferred();
    const onSave = jest.fn(() => oldWrite.promise);
    await mount({onSave});
    await press('home-customize');
    await press('home-window-12');
    let pending!: Promise<void>;
    act(() => {
      pending = button('home-save').props.onPress();
    });
    const nextSave = jest.fn(async () => undefined);
    await rerender({
      scopeKey: 'account-two:workspace-two:tablet',
      value: {...DEFAULT_HOME_PREFERENCES, glucoseWindowHours: 'full-day'},
      onSave: nextSave,
    });
    expect(has('home-editor')).toBe(false);
    expect(graphHours()).toBe('full-day');
    await act(async () => {
      oldWrite.resolve();
      await pending;
    });
    expect(has('home-saved')).toBe(false);
    expect(graphHours()).toBe('full-day');
    expect(nextSave).not.toHaveBeenCalled();
    await press('home-customize');
    expect(button('home-save').props.disabled).toBe(false);
  });

  it('supports All tools as the saved default while preserving access to personal widgets', async () => {
    await mount({value: {...DEFAULT_HOME_PREFERENCES, mode: 'modules'}});
    expect(has('all-tools-content')).toBe(true);
    expect(widgetIds()).toEqual([]);
    expect(
      props.sources.dailyOverview!.loadDailyOverview,
    ).not.toHaveBeenCalled();
    await press('home-tab-personal');
    expect(widgetIds()).toEqual(visibleDefaults);
    expect(props.onSave).not.toHaveBeenCalled();
    await press('home-tab-modules');
    await press('home-customize');
    expect(has('home-editor')).toBe(true);
    expect(has('home-modules-preview')).toBe(true);
    await press('home-mode-personal');
    expect(has('home-modules-preview')).toBe(false);
    await press('home-save');
    expect(has('all-tools-content')).toBe(false);
    expect(props.onSave).toHaveBeenCalledWith(DEFAULT_HOME_PREFERENCES);
    await press('home-customize');
    await press('home-mode-modules');
    await press('home-save');
    expect(has('all-tools-content')).toBe(true);
    expect(widgetIds()).toEqual([]);
  });

  it('prevents editing loading defaults and remains usable when data sources are unavailable', async () => {
    await mount({hydrated: false, sources: {}});
    expect(widgetIds()).toEqual(visibleDefaults);
    expect(button('home-customize').props.disabled).toBe(true);
    await press('home-tab-modules');
    expect(has('all-tools-content')).toBe(true);
    await rerender({hydrated: true});
    expect(button('home-customize').props.disabled).toBe(false);
    await press('home-customize');
    expect(has('home-editor')).toBe(true);
    expect(widgetIds()).toEqual(visibleDefaults);
  });

  it('discards an unsaved draft when the shell explicitly resets Home', async () => {
    await mount({resetSequence: 0});
    await press('home-customize');
    await press('home-window-12');
    await press('home-toggle-chat');
    expect(graphHours()).toBe(12);
    await rerender({resetSequence: 1});
    expect(has('home-editor')).toBe(false);
    expect(graphHours()).toBe(6);
    expect(widgetIds()).toEqual(visibleDefaults);
    expect(props.onSave).not.toHaveBeenCalled();
    await press('home-tab-modules');
    await rerender({resetSequence: 2});
    expect(has('all-tools-content')).toBe(false);
    expect(widgetIds()).toEqual(visibleDefaults);
  });

  it('registers Back to close the draft or tools tab and protects an in-flight save', async () => {
    let back: (() => boolean) | undefined;
    const onRegisterBack = jest.fn((handler: (() => boolean) | undefined) => {
      back = handler;
    });
    const write = deferred();
    await mount({onRegisterBack, onSave: jest.fn(() => write.promise)});
    expect(back?.()).toBe(false);
    await press('home-tab-modules');
    await act(async () => expect(back?.()).toBe(true));
    expect(has('all-tools-content')).toBe(false);
    await press('home-customize');
    await press('home-window-12');
    await act(async () => expect(back?.()).toBe(true));
    expect(has('home-editor')).toBe(false);
    expect(graphHours()).toBe(6);
    expect(props.onSave).not.toHaveBeenCalled();
    await press('home-customize');
    await press('home-window-12');
    let pending!: Promise<void>;
    act(() => {
      pending = button('home-save').props.onPress();
    });
    await act(async () => expect(back?.()).toBe(true));
    expect(has('home-editor')).toBe(true);
    expect(button('home-save').props.disabled).toBe(true);
    // The host can publish a durable value before the save promise settles.
    await rerender({
      value: {...DEFAULT_HOME_PREFERENCES, glucoseWindowHours: 12},
    });
    expect(has('home-editor')).toBe(true);
    await act(async () => {
      write.resolve();
      await pending;
    });
    expect(has('home-editor')).toBe(false);
    expect(graphHours()).toBe(12);
    expect(back?.()).toBe(false);
    act(() => tree!.unmount());
    tree = undefined;
    expect(back).toBeUndefined();
    expect(onRegisterBack).toHaveBeenLastCalledWith(undefined);
  });
});

describe('Home weekly insulin trend', () => {
  let tree: renderer.ReactTestRenderer | undefined;
  const firstDay = new Date(2026, 8, 1).getTime();
  const onOpen = jest.fn();
  const mountWeekly = async (
    summaries: readonly (DailyInsulinSummary | 'error' | undefined)[],
    locale: 'he' | 'en' = 'he',
  ) => {
    const days: HomeWeeklyInsulinDay[] = summaries.map((summary, index) => {
      const period = {
        startMs: firstDay + index * 86_400_000,
        endMs: firstDay + (index + 1) * 86_400_000,
      };
      return !summary ||
        summary === 'error' ||
        summary.quality === 'unavailable'
        ? {period, kind: summary === 'error' ? 'error' : 'unavailable'}
        : {period, kind: 'ready', insulinSummary: summary};
    });
    await act(async () => {
      tree = renderer.create(
        <HomeWidget
          id="weekly-insulin"
          locale={locale}
          nowMs={now()}
          preferences={DEFAULT_HOME_PREFERENCES}
          today={{kind: 'loading'}}
          weeklyGlucose={{kind: 'loading'}}
          weeklyInsulin={{
            kind: 'ready',
            data: {
              period: {startMs: firstDay, endMs: firstDay + 7 * 86_400_000},
              days,
            },
            refreshing: false,
            refreshFailed: false,
          }}
          chatReady
          onOpen={onOpen}
        />,
      );
    });
  };
  const day = (index: number) =>
    tree!.root
      .findAllByProps({
        testID: `home-weekly-insulin-day-${firstDay + index * 86_400_000}`,
      })
      .find(node => node.type === Pressable)!;
  const text = (node: renderer.ReactTestInstance = tree!.root) =>
    node
      .findAllByType(Text)
      .map(item => item.props.children)
      .flat(Infinity)
      .join('');
  const estimatedDay: DailyInsulinSummary = {
    quality: 'partial',
    basalUnits: 1.8,
    bolusUnits: 2,
    basalCoveredMs: 3_600_000,
    basalCoveragePercent: 33,
    estimatedBasalUnits: 3.8,
    estimatedTotalUnits: 5.8,
  };

  afterEach(() => {
    act(() => tree?.unmount());
    tree = undefined;
    onOpen.mockClear();
  });

  it.each(['he', 'en'] as const)(
    'plots seven explicit full estimates with visible and accessible labels in %s',
    async locale => {
      await mountWeekly(
        Array.from({length: 7}, () => estimatedDay),
        locale,
      );
      for (let index = 0; index < 7; index++) {
        expect(text(day(index))).toContain('5.8');
        expect(text(day(index))).toContain(locale === 'he' ? 'משוער' : 'Est.');
        expect(day(index).props.accessibilityLabel).toContain('5.8 U');
        expect(day(index).props.accessibilityLabel).toContain(
          locale === 'he' ? 'סה״כ משוער' : 'Estimated total',
        );
      }
      expect(text()).toContain('7/7');
      await act(async () => day(3).props.onPress());
      expect(onOpen).toHaveBeenCalledWith(
        'weekly-insulin',
        firstDay + 3 * 86_400_000,
      );
    },
  );

  it('keeps recorded totals first, labels partial amounts, and counts a known zero', async () => {
    await mountWeekly([
      {
        quality: 'available',
        basalUnits: 8,
        bolusUnits: 4,
        totalUnits: 12,
        estimatedBasalUnits: 10,
        estimatedTotalUnits: 14,
      },
      estimatedDay,
      {
        quality: 'partial',
        basalUnits: 1.8,
        bolusUnits: 2,
        basalCoveredMs: 3_600_000,
        basalCoveragePercent: 33,
      },
      {
        quality: 'partial',
        bolusUnits: 0,
        basalCoveredMs: 0,
        basalCoveragePercent: 0,
      },
      {quality: 'partial', basalCoveredMs: 0, basalCoveragePercent: 0},
      undefined,
      'error',
    ]);
    expect(day(0).props.accessibilityLabel).toContain('12 U');
    expect(day(0).props.accessibilityLabel).not.toContain('משוער');
    expect(text(day(0))).not.toContain('14');
    expect(day(1).props.accessibilityLabel).toContain('5.8 U');
    expect(day(2).props.accessibilityLabel).toContain('3.8 U');
    expect(day(2).props.accessibilityLabel).toContain('סכום חלקי מתועד');
    expect(text(day(2))).toContain('חלקי');
    expect(day(3).props.accessibilityLabel).toContain('0 U');
    expect(day(3).props.accessibilityLabel).toContain('בולוס מתועד בלבד');
    expect(text(day(3))).toContain('בולוס');
    for (const index of [4, 5, 6]) {
      expect(text(day(index))).toContain('—');
      expect(day(index).props.accessibilityLabel).not.toContain('0 U');
    }
    expect(text()).toContain('4/7');
  });

  it('shows basal alone and rejects an inconsistent full estimate without forging a total', async () => {
    await mountWeekly(
      [
        {
          quality: 'partial',
          basalUnits: 1.8,
          basalCoveredMs: 3_600_000,
          basalCoveragePercent: 33,
        },
        {...estimatedDay, estimatedTotalUnits: 99},
        {
          quality: 'partial',
          basalCoveredMs: 0,
          basalCoveragePercent: 0,
          estimatedBasalUnits: 12.5,
        },
        undefined,
        undefined,
        undefined,
        undefined,
      ],
      'en',
    );
    expect(day(0).props.accessibilityLabel).toContain('1.8 U');
    expect(day(0).props.accessibilityLabel).toContain('Recorded basal only');
    expect(text(day(0))).toContain('Basal');
    expect(day(1).props.accessibilityLabel).toContain('3.8 U');
    expect(day(1).props.accessibilityLabel).toContain('Recorded subtotal');
    expect(text(day(1))).toContain('Partial');
    expect(text()).not.toContain('99');
    expect(day(2).props.accessibilityLabel).toContain('12.5 U');
    expect(day(2).props.accessibilityLabel).toContain('Estimated basal only');
    expect(text(day(2))).toContain('≈Basal');
    expect(text()).toContain('3/7');
  });
});
