import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {
  fetchTreatmentsForDateRangeWithMetadata,
  getBasalProfileHistoryFromNightscout,
} from 'app/api/apiRequests';
import ProductExperienceScreen from 'app/containers/ProductExperienceScreen';
import {
  type DailyOverviewDataSource,
  getLocalDayPeriod,
} from 'app/modules/dailyOverview';

const mockLoadTherapyContext = jest.fn(async () => ({
  quality: {sourceReliability: 'reliable', coveragePercent: 100},
}));
const syntheticProfile = {
  id: 'synthetic-source',
  baseUrl: 'https://synthetic.invalid',
  apiSecretSha1: 'synthetic-credential',
};
let mockProfile: typeof syntheticProfile | null;
const mockEmptyOutbox = [] as const;
let mockJournal: {status: string; workspace?: object};
type WithThresholds = {thresholds: unknown};
let mockProductProps: {
  trendsRuntime?: WithThresholds & {therapyContext?: {dataSource: unknown}};
  dailyOverviewRuntime?: WithThresholds & {dataSource: DailyOverviewDataSource};
  loopChangesRuntime?: WithThresholds;
  previousDaySummaryRuntime?: WithThresholds;
  similarEventsRuntime?: WithThresholds;
} = {};

beforeEach(() => {
  mockProfile = syntheticProfile;
  mockJournal = {status: 'loading'};
  mockProductProps = {};
});

jest.mock('app/api/apiRequests', () => ({
  fetchTreatmentsForDateRangeWithMetadata: jest.fn(),
  getBasalProfileHistoryFromNightscout: jest.fn(),
}));
jest.mock('@react-native-firebase/app', () => ({getApp: () => ({})}));
jest.mock('@react-native-firebase/auth', () => ({
  getAuth: () => ({currentUser: {uid: 'synthetic-user'}}),
}));
jest.mock('@react-native-google-signin/google-signin', () => ({
  GoogleSignin: {},
}));
jest.mock('app/contexts/AppLanguageContext', () => ({
  useAppLanguage: () => ({language: 'en', setLanguage: jest.fn()}),
}));
jest.mock('app/contexts/NightscoutConfigContext', () => ({
  useNightscoutConfig: () => ({
    activeProfile: mockProfile,
    isLoaded: true,
    testProfileConnection: jest.fn(),
    pendingLegacyProfileCount: 0,
    recoverLegacyProfiles: jest.fn(),
  }),
}));
jest.mock('app/contexts/GlucoseSettingsContext', () => ({
  useGlucoseSettings: () => ({
    settings: {
      severeHypo: 54,
      hypo: 70,
      hyper: 140,
      severeHyper: 250,
    },
  }),
}));
jest.mock('app/contexts/AiSettingsContext', () => ({
  useAiSettings: () => ({
    settings: {enabled: false, apiKey: ''},
    credentialSyncStatus: {state: 'idle', pending: false},
    retryCredentialSync: jest.fn(),
    setSetting: jest.fn(),
  }),
}));
jest.mock('app/contexts/ProactiveCareSettingsContext', () => ({
  useProactiveCareSettings: () => ({
    settings: {
      enabled: false,
      preMealAssistance: {},
    },
    setSetting: jest.fn(),
  }),
}));
jest.mock('app/product/app', () => ({
  ProductExperience: (productProps: typeof mockProductProps) => {
    mockProductProps = productProps;
    return null;
  },
}));
jest.mock('app/platform/native/journal', () => ({
  useNativeJournalWorkspace: () => mockJournal,
}));
jest.mock('app/platform/native/mealMedia', () => ({
  nativeMealImagesRuntime: {},
}));
jest.mock('app/platform/native/alerts/nativeOfflineAlertRepositories', () => ({
  createNativeAlertRulesRepository: () => ({}),
  createNativeUpdateCenterRepository: () => ({}),
  activateNativeAlertSynchronization: () => () => undefined,
}));
jest.mock('app/platform/native/product', () => {
  const source = () => ({});
  return {
    createCurrentSnapshotViewModel: source,
    createNativeDayGraphDataSource: source,
    createNativeDayGraphTimelineLoader: source,
    ...jest.requireActual(
      'app/platform/native/product/nativeDailyOverviewDataSource',
    ),
    createNativePreviousDaySummaryDataSource: source,
    createNativeLoopChangesDataSource: source,
    createNativePreMealAssistanceDataSource: source,
    createNativePreMealIntentStore: () => ({load: async () => undefined}),
    decodeNativeProductNavigationIntent: () => undefined,
    createNativeTherapyContextDataSource: () => ({
      loadTherapyContext: mockLoadTherapyContext,
    }),
    createNativeTrendsDataSource: () => ({loadGlucoseSamples: async () => []}),
    useLatestNightscoutSnapshotState: () => ({
      snapshot: null,
      isLoading: false,
      error: null,
    }),
  };
});
jest.mock('app/product/time', () => ({
  useRefreshingNow: () => 100 * 86_400_000,
}));
jest.mock('app/platform/native/personalization', () => ({
  useNativeProductPersonalization: () => ({status: 'ready', preferences: {}}),
}));
jest.mock('app/platform/native/settings', () => ({
  createNativeSettingsDataSource: () => ({}),
  createNativeNightscoutSettingsConnection: () => ({}),
}));
jest.mock('app/product/settings', () => ({SettingsDetailView: () => null}));
jest.mock('app/platform/native/ai', () => ({
  useLegacyAiAnalystModuleRuntime: () => ({}),
}));
jest.mock('app/hooks/useGlucoseRuleNotifications', () => ({
  useGlucoseRuleNotifications: () => undefined,
}));
jest.mock('app/hooks/usePreMealNotifications', () => ({
  usePreMealNotifications: () => undefined,
}));
jest.mock('app/hooks/useProactiveCareUpdateCenter', () => ({
  useProactiveCareUpdateCenter: () => undefined,
}));
jest.mock('app/services/rebaseService', () => ({}));

const props = {
  navigation: {} as React.ComponentProps<
    typeof ProductExperienceScreen
  >['navigation'],
  route: {},
};

it('shares the same personal glucose thresholds across native summaries', async () => {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(<ProductExperienceScreen {...props} />);
  });
  const limits = mockProductProps.dailyOverviewRuntime?.thresholds;
  expect(limits).toEqual({
    veryLowMaxMgDl: 54,
    targetMinMgDl: 70,
    targetMaxMgDl: 140,
    highMaxMgDl: 250,
  });
  expect(mockProductProps.trendsRuntime?.thresholds).toBe(limits);
  expect(mockProductProps.previousDaySummaryRuntime?.thresholds).toBe(limits);
  expect(mockProductProps.loopChangesRuntime?.thresholds).toBe(limits);
  expect(mockProductProps.similarEventsRuntime?.thresholds).toEqual({
    lowBelowMgDl: 70,
    highAboveMgDl: 140,
  });
  act(() => tree.unmount());
});

it('does no historical Trends fetch when the native host or Journal starts', async () => {
  let tree: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(<ProductExperienceScreen {...props} />);
  });
  expect(mockLoadTherapyContext).not.toHaveBeenCalled();
  mockJournal = {
    status: 'ready',
    workspace: {
      scope: {
        workspaceId: 'synthetic-workspace',
        nightscoutSourceId: 'synthetic-source',
      },
      outbox: {
        subscribe: () => () => undefined,
        getSnapshot: () => mockEmptyOutbox,
      },
    },
  };
  await act(async () => tree!.update(<ProductExperienceScreen {...props} />));
  expect(mockLoadTherapyContext).not.toHaveBeenCalled();
  const previousSource =
    mockProductProps.trendsRuntime?.therapyContext?.dataSource;
  expect(previousSource).toBeDefined();
  mockProfile = {...mockProfile!, apiSecretSha1: 'corrected-credential'};
  await act(async () => tree!.update(<ProductExperienceScreen {...props} />));
  expect(mockProductProps.trendsRuntime?.therapyContext?.dataSource).not.toBe(
    previousSource,
  );
  expect(mockLoadTherapyContext).not.toHaveBeenCalled();
  mockProfile = null;
  await act(async () => tree!.update(<ProductExperienceScreen {...props} />));
  expect(mockProductProps.trendsRuntime?.therapyContext).toBeUndefined();
  act(() => tree!.unmount());
});

it('enables the same basal estimate for the native daily runtime and both comparisons', async () => {
  const asOfMs = new Date(2024, 11, 12, 23, 25).getTime();
  const period = getLocalDayPeriod(asOfMs);
  const boluses = [20.25, 19.15, 18.5, 18.5, 18.5, 18.5, 18.5, 18.83];
  const records = boluses.flatMap((insulin, day) => {
    const created_at = new Date(2024, 11, 12 - day, 12).toISOString();
    return [
      {eventType: 'Correction Bolus', created_at, insulin},
      {
        eventType: 'Temp Basal',
        enteredBy: 'loop://fixture',
        created_at,
        duration: 91.5,
        amount: 0.1,
      },
    ];
  });
  jest.mocked(fetchTreatmentsForDateRangeWithMetadata).mockResolvedValue({
    records,
    freshness: {kind: 'fresh', fetchedAtMs: asOfMs},
  });
  jest.mocked(getBasalProfileHistoryFromNightscout).mockResolvedValue([
    {
      startDate: '2024-01-01T00:00:00Z',
      defaultProfile: 'Default',
      store: {Default: {basal: [{time: '00:00', value: 1}]}},
    },
  ]);
  let tree: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(<ProductExperienceScreen {...props} />);
  });
  try {
    const source = mockProductProps.dailyOverviewRuntime!.dataSource;
    const [{insulinSummary}, comparison] = await Promise.all([
      source.loadDailyOverview(period, {asOfMs}),
      source.loadDailyInsulinComparison!({period, asOfMs}),
    ]);
    expect(fetchTreatmentsForDateRangeWithMetadata).toHaveBeenCalledTimes(1);
    expect(getBasalProfileHistoryFromNightscout).toHaveBeenCalled();
    // The completed temp replaces 91.5 minutes of the 1 U/h schedule.
    const estimatedBasal = (23 * 60 + 25 - 91.5) / 60 + 0.1;
    expect(insulinSummary).toMatchObject({
      quality: 'partial',
      basalUnits: 0.1,
      bolusUnits: 20.25,
      basalCoveredMs: 91.5 * 60_000,
      basalCoveragePercent: expect.closeTo(6.51, 2),
    });
    expect(insulinSummary.estimatedBasalUnits).toBeCloseTo(estimatedBasal);
    expect(insulinSummary.estimatedTotalUnits).toBeCloseTo(
      estimatedBasal + 20.25,
    );
    expect(comparison.yesterday?.estimatedTotalUnits).toBeCloseTo(
      estimatedBasal + 19.15,
    );
    expect(comparison.weekAverage?.estimatedTotalUnits).toBeCloseTo(
      estimatedBasal + 18.64,
    );
  } finally {
    act(() => tree!.unmount());
  }
});
