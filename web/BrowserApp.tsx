import React, {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {useWindowDimensions} from 'react-native';
import type {JournalWorkspace} from '../src/modules/journal';
import {interpretAlertRuleDraft} from '../src/modules/alerts';
import type {CurrentDataSource} from '../src/modules/currentData';
import type {MealImagesRuntime} from '../src/modules/mealMedia';
import {
  coreDestinationRegistry,
  type DestinationLocale,
} from '../src/product/destinations';
import {selectCurrentSnapshotTarget} from '../src/product/hub';
import {getPersonalizationLayout} from '../src/product/personalization';
import type {
  PersonalizationLayout,
  ProductPersonalizationChange,
  StoredProductPersonalization,
} from '../src/product/personalization';
import {createNativeSettingsDataSource} from '../src/platform/native/settings/nativeSettingsDataSource';
import {WEB_BUILD_INFO} from './buildInfo';
import type {AlertsModuleRuntime} from '../src/product/alerts';
import {
  AuthenticatedWebApiClient,
  activateBrowserNightscoutStatusMonitor,
  BrowserAiService,
  BrowserFirebaseAuth,
  BrowserNightscoutClient,
  createAuthenticatedBrowserWorkspaceScope,
  createBrowserAiEvidenceProvider,
  createBrowserCurrentDataSource,
  createBrowserAlertRulesRepository,
  createBrowserFirebaseAlertsRemoteAdapter,
  createBrowserFirebaseJournalRemoteAdapter,
  createBrowserJournalEngine,
  createBrowserJournalRetryTrigger,
  createBrowserKeyValueStore,
  createBrowserMealImagesRuntime,
  createBrowserNightscoutDataSources,
  createBrowserPreMealAssistanceController,
  createBrowserProductPersonalizationRepository,
  createBrowserUpdateCenterRepository,
  createFirestoreRestGateway,
  createOpaqueBrowserId,
  createWebDestinationRuntime,
  getOrCreateBrowserWorkspaceScope,
  tryParseWebRuntimeConfig,
  useBrowserAiAnalystRuntime,
  useBrowserCurrentSnapshot,
} from '../src/platform/web';
import type {
  BrowserPreMealAssistanceController,
  BrowserFirebaseAuthSnapshot,
  BrowserNightscoutStatus,
  IndexedDbKeyValueStore,
  WebRuntimeConfig,
} from '../src/platform/web';
import {ConnectionPanel} from './ConnectionPanel';
import {
  emptyMarker,
  markerKey,
  resolveConnections,
  type ConnectionMarker,
} from './connectionStatus';
import {
  disableGoogleAutoSelect,
  GoogleSignInButton,
} from './GoogleSignInButton';
import {queueBrowserPersonalizationSave} from './browserPersonalizationSave';
import {PrivacyView} from '../src/product/privacy/PrivacyView';
import {PrivacyControlsContext} from '../src/product/privacy/PrivacyControlsContext';
import {createBrowserPrivacyService} from '../src/platform/web/privacy/browserPrivacyService';
import {
  clearPrivacySession,
  registerPrivacySession,
  type PrivacyConsent,
} from '../src/modules/privacy';
import {accountWorkspaceScopeId} from '../src/modules/privacy/localAccountCleanup';
import {readCachedConnections} from './connectionStatus';
import {
  createBrowserGlucoseRanges,
  type BrowserGlucoseRanges,
} from '../src/platform/web/settings/browserGlucoseRanges';

const ProductExperience = React.lazy(() =>
  import('../src/product/app/ProductExperience').then(module => ({
    default: module.ProductExperience,
  })),
);

const LANGUAGE_STORAGE_KEY = 'shani.web.language.v1';

type RuntimeGlobal = typeof globalThis & {
  __SHANI_WEB_CONFIG__?: {
    readonly firebaseApiKey?: string;
    readonly firebaseProjectId?: string;
    readonly firebaseStorageBucket?: string;
    readonly firestoreRulesSchemaVersion?: number;
    readonly googleClientId?: string;
    readonly apiBaseUrl?: string;
  };
};

const globalConfig = (globalThis as RuntimeGlobal).__SHANI_WEB_CONFIG__;
const environmentProjectId =
  globalConfig?.firebaseProjectId ?? import.meta.env.VITE_FIREBASE_PROJECT_ID;
const CONFIG_RESULT = tryParseWebRuntimeConfig({
  firestoreRulesSchemaVersion:
    globalConfig?.firestoreRulesSchemaVersion ??
    import.meta.env.VITE_FIRESTORE_RULES_SCHEMA_VERSION,
  firebaseApiKey:
    globalConfig?.firebaseApiKey ?? import.meta.env.VITE_FIREBASE_API_KEY,
  firebaseProjectId: environmentProjectId,
  firebaseStorageBucket:
    globalConfig?.firebaseStorageBucket ??
    import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  googleClientId:
    globalConfig?.googleClientId ?? import.meta.env.VITE_GOOGLE_WEB_CLIENT_ID,
  apiBaseUrl:
    globalConfig?.apiBaseUrl ??
    import.meta.env.VITE_SHANI_API_BASE_URL ??
    (typeof environmentProjectId === 'string'
      ? `https://us-central1-${environmentProjectId}.cloudfunctions.net/shaniApi`
      : undefined),
});

const COPY = {
  en: {
    appName: 'Shani Diabetes',
    local: 'Offline-first',
    connected: 'Cloud sync active',
    offline: 'Working offline',
    localOnly: 'Local workspace',
    loading: 'Opening your workspace…',
    failed: 'The browser workspace could not be opened.',
    retry: 'Try again',
    english: 'English',
    hebrew: 'עברית',
    connections: 'Connections',
    signOut: 'Sign out',
    signedInAs: 'Signed in as',
    cloudMissing:
      'Cloud configuration is not present in this build. Local meals, activity, personalization, and navigation remain available.',
  },
  he: {
    appName: 'Shani Diabetes',
    local: 'עובד קודם מקומית',
    connected: 'סנכרון ענן פעיל',
    offline: 'עובד ללא חיבור',
    localOnly: 'סביבת עבודה מקומית',
    loading: 'פותח את סביבת העבודה…',
    failed: 'לא הצלחנו לפתוח את סביבת העבודה בדפדפן.',
    retry: 'ניסיון נוסף',
    english: 'English',
    hebrew: 'עברית',
    connections: 'חיבורים',
    signOut: 'התנתקות',
    signedInAs: 'מחובר בתור',
    cloudMissing:
      'הגדרת הענן אינה קיימת בבילד הזה. ארוחות, פעילות, התאמה אישית וניווט עדיין זמינים מקומית.',
  },
} as const;

interface BrowserResources {
  readonly keyValueStore: IndexedDbKeyValueStore;
  readonly glucoseRanges: BrowserGlucoseRanges;
  readonly personalizationRepository: ReturnType<
    typeof createBrowserProductPersonalizationRepository
  >;
  readonly personalizationScope: Parameters<
    ReturnType<typeof createBrowserProductPersonalizationRepository>['open']
  >[0];
  readonly scope: JournalWorkspace['scope'];
  readonly api?: AuthenticatedWebApiClient;
  readonly aiService: BrowserAiService;
  readonly nightscout: BrowserNightscoutStatus;
  readonly aiConfigured: boolean;
  readonly aiEnabled: boolean;
  readonly nightscoutClient?: BrowserNightscoutClient;
  readonly currentDataSource?: CurrentDataSource;
  readonly currentDataScopeKey: () => string;
  readonly journalRemote: boolean;
  readonly alertsRuntime: AlertsModuleRuntime;
  readonly preMealAssistance: BrowserPreMealAssistanceController;
  readonly mealImagesRuntime: MealImagesRuntime;
  readonly accountLabel?: string;
}

type BootstrapState =
  | {readonly status: 'loading'}
  | {readonly status: 'error'; readonly message: string}
  | {
      readonly status: 'ready';
      readonly workspace: JournalWorkspace;
      readonly personalization: StoredProductPersonalization;
      readonly resources: BrowserResources;
    };

type BrowserBootstrapSession =
  | {readonly status: 'loading' | 'signed-out'}
  | {
      readonly status: 'signed-in';
      readonly uid: string;
      readonly email: string;
      readonly displayName?: string;
    };

const readInitialLocale = (): DestinationLocale => {
  try {
    const stored = globalThis.localStorage?.getItem(LANGUAGE_STORAGE_KEY);
    if (stored === 'en' || stored === 'he') {
      return stored;
    }
  } catch {
    // The language still works for this session.
  }
  return globalThis.navigator?.language?.toLowerCase().startsWith('he')
    ? 'he'
    : 'en';
};

const writeLocale = (locale: DestinationLocale): void => {
  try {
    globalThis.localStorage?.setItem(LANGUAGE_STORAGE_KEY, locale);
  } catch {
    // The language still works for this session.
  }
};

const BrowserProduct = (props: {
  readonly locale: DestinationLocale;
  readonly layout: PersonalizationLayout;
  readonly state: Extract<BootstrapState, {status: 'ready'}>;
  readonly savePersonalization: (
    change: ProductPersonalizationChange,
  ) => Promise<void>;
  readonly setLocale: (locale: DestinationLocale) => void;
  readonly setAiEnabled: (enabled: boolean) => Promise<void>;
  readonly openConnections: () => void;
  readonly authConnection?: 'online' | 'offline';
}) => {
  const {
    locale,
    layout,
    state,
    savePersonalization,
    setLocale: applyLocale,
    setAiEnabled,
    openConnections,
    authConnection,
  } = props;
  const {resources} = state;
  const thresholds = useSyncExternalStore(
    resources.glucoseRanges.subscribe,
    resources.glucoseRanges.getSnapshot,
    resources.glucoseRanges.getSnapshot,
  );
  const alertRuleInterpreter = useMemo(
    () => ({
      availability: (!resources.aiEnabled
        ? 'disabled'
        : resources.aiConfigured
        ? 'ready'
        : 'missing-credentials') as
        | 'ready'
        | 'disabled'
        | 'missing-credentials',
      interpret: (request: string) =>
        interpretAlertRuleDraft(request, prompt =>
          resources.aiService.chat([{role: 'user', content: prompt}]),
        ),
      onOpenSettings: openConnections,
    }),
    [
      openConnections,
      resources.aiConfigured,
      resources.aiEnabled,
      resources.aiService,
    ],
  );
  const alertsRuntime = useMemo<AlertsModuleRuntime>(
    () => ({
      ...resources.alertsRuntime,
      alertRules: {
        ...resources.alertsRuntime.alertRules,
        interpreter: alertRuleInterpreter,
      },
    }),
    [alertRuleInterpreter, resources.alertsRuntime],
  );
  const preMealAssistance = useSyncExternalStore(
    resources.preMealAssistance.subscribe,
    resources.preMealAssistance.getSnapshot,
    resources.preMealAssistance.getSnapshot,
  );
  const dataSources = useMemo(
    () =>
      resources.nightscoutClient === undefined
        ? undefined
        : createBrowserNightscoutDataSources({
            client: resources.nightscoutClient,
            summaryStorage: {
              store: resources.keyValueStore,
              assertCurrent: resources.currentDataScopeKey,
            },
            sourceId:
              resources.nightscout.sourceId ??
              resources.scope.nightscoutSourceId,
            locale,
            journal: state.workspace,
            thresholds,
          }),
    [
      locale,
      resources.currentDataScopeKey,
      resources.keyValueStore,
      resources.nightscout.sourceId,
      resources.nightscoutClient,
      resources.scope.nightscoutSourceId,
      state.workspace,
      thresholds,
    ],
  );
  const runtime = useMemo(
    () =>
      createWebDestinationRuntime({
        authenticated: resources.api !== undefined,
        journalRemote: resources.journalRemote,
        nightscout: dataSources !== undefined,
        ai: resources.api !== undefined,
        alerts: true,
        locale,
      }),
    [dataSources, locale, resources.api, resources.journalRemote],
  );
  const currentSnapshotTarget = useMemo(
    () => selectCurrentSnapshotTarget(coreDestinationRegistry, {runtime}),
    [runtime],
  );
  const currentDataSource = resources.currentDataSource;
  const currentSnapshot = useBrowserCurrentSnapshot({
    ...(currentDataSource === undefined ? {} : {currentDataSource}),
    locale,
    target: currentSnapshotTarget,
  });
  const aiEvidenceProvider = useMemo(
    () =>
      resources.nightscoutClient === undefined ||
      resources.nightscout.sourceId === undefined
        ? undefined
        : createBrowserAiEvidenceProvider({
            client: resources.nightscoutClient,
            ...(currentDataSource === undefined ? {} : {currentDataSource}),
            getScopeKey: resources.currentDataScopeKey,
            sourceId: resources.nightscout.sourceId,
            thresholds,
            getThresholds: resources.glucoseRanges.getSnapshot,
          }),
    [currentDataSource, resources.currentDataScopeKey, resources.glucoseRanges, resources.nightscout.sourceId, resources.nightscoutClient, thresholds],
  );
  const aiRuntime = useBrowserAiAnalystRuntime({
    service: resources.aiService,
    storage: resources.keyValueStore,
    scopeId: accountWorkspaceScopeId(resources.scope),
    accountScope: resources.scope,
    locale,
    enabled: resources.aiEnabled,
    credentialConfigured: resources.aiConfigured,
    ...(aiEvidenceProvider === undefined
      ? {}
      : {evidenceProvider: aiEvidenceProvider}),
    onOpenSettings: openConnections,
  });
  const settingsDataSource = useMemo(
    () =>
      createNativeSettingsDataSource({
        appInfo: WEB_BUILD_INFO,
        language: locale,
        layout,
        personalization: state.personalization,
        savePersonalization,
        setLanguage: async language => applyLocale(language),
        glucoseRanges: {
          thresholds,
          save: resources.glucoseRanges.save,
        },
        ai: {
          enabled: resources.aiEnabled,
          credentialConfigured: resources.aiConfigured,
          setEnabled: setAiEnabled,
        },
        preMealAssistance: {
          ...preMealAssistance.settings,
          setSettings: settings =>
            resources.preMealAssistance.setSettings(settings),
        },
        account: {
          status: resources.api ? 'signed-in' : 'signed-out',
          ...(resources.accountLabel === undefined
            ? {}
            : {displayLabel: resources.accountLabel}),
        },
        nightscout: {
          status: resources.nightscout.configured
            ? 'connected'
            : 'not-connected',
          ...(resources.nightscout.displayLabel === undefined
            ? {}
            : {displayLabel: resources.nightscout.displayLabel}),
          credentialConfigured: resources.nightscout.configured,
        },
        offline: {
          status:
            authConnection === 'offline'
              ? 'offline'
              : state.workspace.outbox.getSnapshot().length > 0
              ? 'syncing'
              : 'ready',
          pendingWrites: state.workspace.outbox.getSnapshot().length,
        },
      }),
    [
      applyLocale,
      layout,
      locale,
      savePersonalization,
      setAiEnabled,
      state.personalization,
      state.workspace.outbox,
      resources.accountLabel,
      resources.aiConfigured,
      resources.aiEnabled,
      resources.api,
      resources.nightscout,
      resources.preMealAssistance,
      resources.glucoseRanges,
      thresholds,
      preMealAssistance.settings,
      authConnection,
    ],
  );
  return (
    <ProductExperience
      aiRuntime={aiRuntime}
      alertsRuntime={alertsRuntime}
      {...(currentSnapshot === undefined ? {} : {currentSnapshot})}
      {...(dataSources === undefined
        ? {}
        : {
            trendsRuntime: {
              dataSource: dataSources.trends,
              thresholds,
              therapyContext: {
                dataSource: dataSources.therapyContext,
              },
            },
            dayGraphRuntime: {
              dataSource: dataSources.dayGraph,
              preMealAssistance: {
                settings: preMealAssistance.settings,
                dataSource: resources.preMealAssistance.dataSource,
                intentActive:
                  preMealAssistance.intent !== undefined &&
                  preMealAssistance.intent.expiresAtMs > Date.now(),
                onStartIntent: () => resources.preMealAssistance.startIntent(),
                onClearIntent: () => resources.preMealAssistance.clearIntent(),
              },
            },
            dailyOverviewRuntime: {
              dataSource: dataSources.dailyOverview,
              thresholds,
            },
            previousDaySummaryRuntime: {
              dataSource: dataSources.previousDaySummary,
              thresholds,
            },
            similarEventsRuntime: {
              dataSource: dataSources.similarEvents,
              thresholds: {
                lowBelowMgDl: thresholds.targetMinMgDl,
                highAboveMgDl: thresholds.targetMaxMgDl,
              },
              timeZoneOffsetMinutes: -new Date().getTimezoneOffset(),
            },
            loopChangesRuntime: {
              dataSource: dataSources.loopChanges,
              thresholds,
            },
          })}
      journalWorkspace={state.workspace}
      mealImagesRuntime={resources.mealImagesRuntime}
      locale={locale}
      onPersonalizationChange={savePersonalization}
      personalization={state.personalization}
      personalizationLayout={layout}
      runtime={runtime}
      settingsRuntime={{
        dataSource: settingsDataSource,
        onOpenSection: section => {
          if (
            section === 'account' ||
            section === 'nightscout' ||
            section === 'ai-credentials' ||
            section === 'diagnostics'
          ) {
            openConnections();
          }
        },
      }}
    />
  );
};

export const BrowserApp = () => {
  const {width} = useWindowDimensions();
  const layout = useMemo(() => getPersonalizationLayout('web', width), [width]);
  const [locale, setLocale] = useState<DestinationLocale>(readInitialLocale);
  const [bootstrapAttempt, setBootstrapAttempt] = useState(0);
  const [connectionRevision, setConnectionRevision] = useState(0);
  const [panelOpen, setPanelOpen] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [privacyState, setPrivacyState] = useState<{
    uid?: string;
    loading: boolean;
    consent: PrivacyConsent | null;
    deleting: boolean;
  }>({loading: true, consent: null, deleting: false});
  const [privacyRevision, setPrivacyRevision] = useState(0);
  const [deletionRecoveryOwner, setDeletionRecoveryOwner] = useState<
    string | null
  >(null);
  const connectionsChanged = useRef(false);
  const [authError, setAuthError] = useState<string | undefined>(undefined);
  const [state, setState] = useState<BootstrapState>({status: 'loading'});
  const [storage] = useState(() => {
    try {
      return {ok: true as const, value: createBrowserKeyValueStore()};
    } catch (error) {
      return {
        ok: false as const,
        message:
          error instanceof Error ? error.message : 'IndexedDB is unavailable.',
      };
    }
  });
  const [auth, setAuth] = useState<BrowserFirebaseAuth | undefined>();
  const [authSnapshot, setAuthSnapshot] = useState<BrowserFirebaseAuthSnapshot>(
    CONFIG_RESULT.ok ? {status: 'loading'} : {status: 'signed-out'},
  );
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const appliedPersonalizationLayoutRef = useRef<
    PersonalizationLayout | undefined
  >(undefined);
  const bootstrapIdentity =
    authSnapshot.status === 'signed-in' ? authSnapshot.identity : undefined;
  const bootstrapSession = useMemo<BrowserBootstrapSession>(() => {
    if (authSnapshot.status === 'loading') {
      return {status: 'loading'};
    }
    if (
      authSnapshot.status === 'signed-out' ||
      bootstrapIdentity === undefined
    ) {
      return {status: 'signed-out'};
    }
    return {
      status: 'signed-in',
      uid: bootstrapIdentity.uid,
      email: bootstrapIdentity.email,
      ...(bootstrapIdentity.displayName === undefined
        ? {}
        : {displayName: bootstrapIdentity.displayName}),
    };
  }, [authSnapshot.status, bootstrapIdentity]);
  const bootstrapScopeTokenRef = useRef(0);
  const writeTail = useRef<Promise<void>>(Promise.resolve());
  const personalizationWriteRevision = useRef(0);
  const personalizationHostState = useRef(state);
  personalizationHostState.current = state;

  useEffect(() => {
    document.documentElement.dir = locale === 'he' ? 'rtl' : 'ltr';
    document.documentElement.lang = locale;
    writeLocale(locale);
  }, [locale]);

  useEffect(() => {
    if (!CONFIG_RESULT.ok || !storage.ok) {
      return;
    }
    const client = new BrowserFirebaseAuth({
      apiKey: CONFIG_RESULT.value.firebaseApiKey,
      storage: storage.value,
    });
    setAuth(client);
    const unsubscribe = client.subscribe(() =>
      setAuthSnapshot(client.getSnapshot()),
    );
    client.initialize().catch(error => {
      setAuthError(
        error instanceof Error ? error.message : 'Authentication failed.',
      );
      setAuthSnapshot({status: 'signed-out'});
    });
    return unsubscribe;
  }, [storage]);

  const privacyUid =
    authSnapshot.status === 'signed-in' ? authSnapshot.identity.uid : undefined;
  const privacyService = useMemo(
    () =>
      CONFIG_RESULT.ok && auth && storage.ok
        ? createBrowserPrivacyService({
            api: new AuthenticatedWebApiClient({
              baseUrl: CONFIG_RESULT.value.apiBaseUrl,
              auth,
            }),
            storage: storage.value,
            auth,
          })
        : undefined,
    [auth, storage],
  );
  useEffect(() => {
    let active = true;
    clearPrivacySession();
    if (privacyService) {
      privacyService.recoveryOwner().then(value => {
        if (active) {
          setDeletionRecoveryOwner(value);
        }
      });
    }
    if (!privacyUid || !privacyService) {
      setPrivacyState({loading: false, consent: null, deleting: false});
      return;
    }
    setPrivacyState({
      uid: privacyUid,
      loading: true,
      consent: null,
      deleting: false,
    });
    privacyService.load(privacyUid).then(value => {
      if (!active) {
        return;
      }
      registerPrivacySession(privacyUid, value.deleting ? null : value.consent);
      setPrivacyState({uid: privacyUid, loading: false, ...value});
    });
    return () => {
      active = false;
      clearPrivacySession();
    };
  }, [privacyUid, privacyService, privacyRevision]);
  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.key === 'shani.web.privacy.changed') {
        setPrivacyRevision(value => value + 1);
      }
    };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, []);
  const privacyReady =
    privacyUid === undefined ||
    (!privacyState.loading && privacyState.uid === privacyUid);
  const privacyCloud =
    privacyReady &&
    privacyState.consent?.cloudSync === true &&
    !privacyState.deleting &&
    !privacyOpen;
  const notifyPrivacyChanged = () => {
    try {
      globalThis.localStorage.setItem(
        'shani.web.privacy.changed',
        `${Date.now()}:${Math.random()}`,
      );
    } catch {
      /* best effort cross-tab wakeup */
    }
  };
  const privacyRuntime = {
    consent: privacyState.consent,
    saveConsent: async (cloudSync: boolean, aiProcessing: boolean) => {
      if (!privacyUid || !privacyService) {
        throw new Error('Sign in first.');
      }
      registerPrivacySession(privacyUid, null);
      const capturedAuthRevision = auth?.getSessionRevision();
      setPrivacyState(previous => ({...previous, consent: null}));
      const consent = await privacyService.save(
        privacyUid,
        cloudSync,
        aiProcessing,
      );
      if (
        auth?.getIdentity()?.uid !== privacyUid ||
        auth?.getSessionRevision() !== capturedAuthRevision
      ) {
        throw new Error('Account changed.');
      }
      registerPrivacySession(privacyUid, consent);
      setPrivacyState({
        uid: privacyUid,
        loading: false,
        consent,
        deleting: false,
      });
      setPrivacyOpen(false);
      notifyPrivacyChanged();
    },
    deleteAccount: async () => {
      const owner = deletionRecoveryOwner ?? privacyUid;
      if (!owner || !privacyService) {
        throw new Error('Sign in first.');
      }
      registerPrivacySession(owner, null);
      setPrivacyState(previous => ({...previous, deleting: true}));
      notifyPrivacyChanged();
      await writeTail.current.catch(() => undefined);
      try {
        await privacyService.deleteAccount(owner);
        setDeletionRecoveryOwner(null);
      } catch (error) {
        setDeletionRecoveryOwner(await privacyService.recoveryOwner());
        throw error;
      }
      setPrivacyOpen(false);
      notifyPrivacyChanged();
    },
    reauthenticate: async () => {
      if (auth) {
        await auth.signOut();
      }
    },
    ...((privacyState.consent && !privacyState.deleting) || !privacyUid
      ? {
          onClose: () => {
            if (privacyUid) {
              registerPrivacySession(privacyUid, privacyState.consent);
            }
            setPrivacyOpen(false);
          },
        }
      : {}),
  };

  useEffect(() => {
    const scopeToken = bootstrapScopeTokenRef.current + 1;
    bootstrapScopeTokenRef.current = scopeToken;
    let active = true;
    const isCurrentScope = (): boolean =>
      active && bootstrapScopeTokenRef.current === scopeToken;
    let deactivateSync: (() => void) | undefined;
    let deactivateAlertsSync: (() => void) | undefined;
    let mealImagesHandle:
      | ReturnType<typeof createBrowserMealImagesRuntime>
      | undefined;
    setState({status: 'loading'});
    const open = async () => {
      if (!privacyReady || privacyState.deleting) {
        return;
      }
      if (!storage.ok) {
        throw new Error(storage.message);
      }
      const keyValueStore = storage.value;
      const signedIn =
        privacyCloud &&
        CONFIG_RESULT.ok &&
        auth !== undefined &&
        bootstrapSession.status === 'signed-in';
      let config: WebRuntimeConfig | undefined;
      let api: AuthenticatedWebApiClient | undefined;
      let marker = emptyMarker();
      let scope: JournalWorkspace['scope'];
      let gateway: ReturnType<typeof createFirestoreRestGateway> | undefined;
      if (signedIn) {
        config = CONFIG_RESULT.value;
        api = new AuthenticatedWebApiClient({
          baseUrl: config.apiBaseUrl,
          auth,
        });
        marker = await resolveConnections({
          uid: bootstrapSession.uid,
          api,
          storage: keyValueStore,
        });
        const sourceId =
          marker.nightscout.sourceId ?? 'nightscout-unconfigured';
        scope = createAuthenticatedBrowserWorkspaceScope({
          uid: bootstrapSession.uid,
          workspaceId:
            marker.nightscout.workspaceId ?? 'workspace_unconfigured',
          nightscoutSourceId: sourceId,
        });
        if ((config.firestoreRulesSchemaVersion ?? 0) >= 2) {
          gateway = createFirestoreRestGateway({
            projectId: config.firebaseProjectId,
            auth,
          });
        }
        if (!isCurrentScope()) {
          return;
        }
      } else if (bootstrapSession.status === 'signed-in') {
        marker = await readCachedConnections(
          keyValueStore,
          bootstrapSession.uid,
        );
        scope = createAuthenticatedBrowserWorkspaceScope({
          uid: bootstrapSession.uid,
          workspaceId:
            marker.nightscout.workspaceId ?? 'workspace_unconfigured',
          nightscoutSourceId:
            marker.nightscout.sourceId ?? 'nightscout-unconfigured',
        });
      } else {
        scope = getOrCreateBrowserWorkspaceScope(
          globalThis.localStorage,
          createOpaqueBrowserId,
        );
      }
      const glucoseRanges = createBrowserGlucoseRanges({
        storage: keyValueStore,
        scope,
        isCurrentScope,
      });
      await glucoseRanges.initialize();
      if (!isCurrentScope()) {
        return;
      }
      const remoteAdapter =
        signedIn && gateway
          ? createBrowserFirebaseJournalRemoteAdapter({gateway, auth})
          : undefined;
      mealImagesHandle = createBrowserMealImagesRuntime({
        scope,
        strings: keyValueStore,
        ...(signedIn &&
        config !== undefined &&
        (config.firestoreRulesSchemaVersion ?? 0) >= 2
          ? {
              auth,
              storageBucket: config.firebaseStorageBucket,
            }
          : {}),
      });
      if (!isCurrentScope()) {
        mealImagesHandle.dispose();
        return;
      }
      const journalResult = await createBrowserJournalEngine(
        keyValueStore,
        remoteAdapter,
        mealImagesHandle.store,
      ).open(scope);
      if (!journalResult.ok) {
        throw new Error(journalResult.error.message);
      }
      const workspace = journalResult.value;
      if (!isCurrentScope()) {
        return;
      }
      if (remoteAdapter) {
        deactivateSync = workspace.sync.activate({
          retryTrigger: createBrowserJournalRetryTrigger(),
        });
      }
      const personalizationRepository =
        createBrowserProductPersonalizationRepository({
          storage: keyValueStore,
          ...(gateway === undefined || auth === undefined
            ? {}
            : {gateway, auth}),
        });
      const personalizationScope = {...scope, layout: layoutRef.current};
      let personalization = await personalizationRepository.open(
        personalizationScope,
      );
      if (!isCurrentScope()) {
        return;
      }
      if (gateway) {
        const synchronized = await personalizationRepository.synchronize(
          personalizationScope,
        );
        personalization = synchronized.preferences;
      }
      if (!isCurrentScope()) {
        return;
      }
      appliedPersonalizationLayoutRef.current = personalizationScope.layout;
      const alertsRemote =
        signedIn && gateway && config !== undefined && auth !== undefined
          ? createBrowserFirebaseAlertsRemoteAdapter({
              projectId: config.firebaseProjectId,
              auth,
              gateway,
            })
          : undefined;
      const alertsSync =
        alertsRemote === undefined
          ? undefined
          : {
              scope: {
                ownerProductUserId: scope.productUserId,
                workspaceId: scope.workspaceId,
              },
              remote: alertsRemote,
            };
      const alertRules = createBrowserAlertRulesRepository({
        storage: keyValueStore,
        scopeId: accountWorkspaceScopeId(scope),
        accountScope: scope,
        ...(alertsSync === undefined ? {} : {sync: alertsSync}),
      });
      const updateCenter = createBrowserUpdateCenterRepository({
        storage: keyValueStore,
        scopeId: accountWorkspaceScopeId(scope),
        accountScope: scope,
        ...(alertsSync === undefined ? {} : {sync: alertsSync}),
      });
      await Promise.all([alertRules.refresh(), updateCenter.refresh()]);
      if (!isCurrentScope()) {
        return;
      }
      if ('activate' in alertRules && 'activate' in updateCenter) {
        const retryTrigger = createBrowserJournalRetryTrigger();
        const deactivateRules = alertRules.activate(retryTrigger);
        const deactivateUpdates = updateCenter.activate(retryTrigger);
        deactivateAlertsSync = () => {
          deactivateRules();
          deactivateUpdates();
        };
      }
      let nightscoutClient: BrowserNightscoutClient | undefined;
      if (
        api &&
        marker.nightscout.configured &&
        marker.nightscout.sourceId &&
        marker.nightscout.workspaceId
      ) {
        nightscoutClient = new BrowserNightscoutClient({
          api,
          storage: keyValueStore,
          sourceId: marker.nightscout.sourceId,
          workspaceId: marker.nightscout.workspaceId,
          onRebootstrapRequired: () => {
            if (isCurrentScope()) {
              setConnectionRevision(revision => revision + 1);
            }
          },
        });
      }
      const currentDataScopeKey = (): string => {
        if (!isCurrentScope()) {
          throw new Error('Current data source changed during loading.');
        }
        return String(scopeToken);
      };
      const currentDataSource = nightscoutClient === undefined ? undefined : createBrowserCurrentDataSource({
        client: nightscoutClient,
        getScopeKey: currentDataScopeKey,
      });
      const preMealAssistance = createBrowserPreMealAssistanceController({
        storage: keyValueStore,
        scope,
        ...(nightscoutClient === undefined ? {} : {client: nightscoutClient}),
        ...(currentDataSource === undefined ? {} : {currentDataSource}),
      });
      await preMealAssistance.initialize();
      if (!isCurrentScope()) {
        return;
      }
      setState({
        status: 'ready',
        workspace,
        personalization,
        resources: {
          keyValueStore,
          glucoseRanges,
          personalizationRepository,
          personalizationScope,
          scope,
          ...(api === undefined ? {} : {api}),
          aiService:
            api === undefined
              ? new BrowserAiService({
                  requestJson: async () => {
                    throw new Error('Sign in before using AI.');
                  },
                })
              : new BrowserAiService(api),
          nightscout: marker.nightscout,
          aiConfigured: marker.aiConfigured,
          aiEnabled: marker.aiEnabled,
          ...(nightscoutClient === undefined ? {} : {nightscoutClient}),
          ...(currentDataSource === undefined ? {} : {currentDataSource}),
          currentDataScopeKey,
          journalRemote: Boolean(remoteAdapter),
          alertsRuntime: {
            alertRules: {repository: alertRules},
            updateCenter: {repository: updateCenter},
          },
          preMealAssistance,
          mealImagesRuntime: mealImagesHandle.runtime,
          ...(signedIn
            ? {
                accountLabel:
                  bootstrapSession.displayName ?? bootstrapSession.email,
              }
            : {}),
        },
      });
    };
    if (CONFIG_RESULT.ok && bootstrapSession.status === 'loading') {
      return;
    }
    open().catch(error => {
      deactivateSync?.();
      deactivateSync = undefined;
      deactivateAlertsSync?.();
      deactivateAlertsSync = undefined;
      mealImagesHandle?.dispose();
      mealImagesHandle = undefined;
      if (isCurrentScope()) {
        setState({
          status: 'error',
          message:
            error instanceof Error ? error.message : 'Unknown browser error',
        });
      }
    });
    return () => {
      active = false;
      if (bootstrapScopeTokenRef.current === scopeToken) {
        bootstrapScopeTokenRef.current += 1;
      }
      deactivateSync?.();
      deactivateAlertsSync?.();
      mealImagesHandle?.dispose();
    };
  }, [
    auth,
    bootstrapSession,
    bootstrapAttempt,
    connectionRevision,
    storage,
    privacyCloud,
    privacyReady,
    privacyState.deleting,
  ]);

  const statusMonitorApi =
    state.status === 'ready' ? state.resources.api : undefined;
  const statusMonitorNightscout =
    state.status === 'ready' ? state.resources.nightscout : undefined;

  useEffect(() => {
    if (
      statusMonitorApi === undefined ||
      statusMonitorNightscout === undefined
    ) {
      return undefined;
    }
    return activateBrowserNightscoutStatusMonitor({
      currentStatus: statusMonitorNightscout,
      readStatus: () => BrowserNightscoutClient.status(statusMonitorApi),
      onIdentityChanged: () => setConnectionRevision(revision => revision + 1),
    });
  }, [statusMonitorApi, statusMonitorNightscout]);

  const activePersonalizationRepository =
    state.status === 'ready'
      ? state.resources.personalizationRepository
      : undefined;
  const activePersonalizationProductUserId =
    state.status === 'ready' ? state.resources.scope.productUserId : undefined;
  const activePersonalizationWorkspaceId =
    state.status === 'ready' ? state.resources.scope.workspaceId : undefined;
  const activePersonalizationNightscoutSourceId =
    state.status === 'ready'
      ? state.resources.scope.nightscoutSourceId
      : undefined;
  const activePersonalizationHasRemote =
    state.status === 'ready' && state.resources.api !== undefined;

  useEffect(() => {
    if (
      activePersonalizationRepository === undefined ||
      activePersonalizationProductUserId === undefined ||
      activePersonalizationWorkspaceId === undefined ||
      activePersonalizationNightscoutSourceId === undefined ||
      appliedPersonalizationLayoutRef.current === layout
    ) {
      return undefined;
    }
    let active = true;
    const scope = {
      productUserId: activePersonalizationProductUserId,
      workspaceId: activePersonalizationWorkspaceId,
      nightscoutSourceId: activePersonalizationNightscoutSourceId,
      layout,
    };
    appliedPersonalizationLayoutRef.current = layout;
    setState(previous =>
      previous.status === 'ready' &&
      previous.resources.personalizationRepository ===
        activePersonalizationRepository
        ? {
            ...previous,
            resources: {
              ...previous.resources,
              personalizationScope: scope,
            },
          }
        : previous,
    );
    const run = writeTail.current.then(async () => {
      let personalization = await activePersonalizationRepository.open(scope);
      if (activePersonalizationHasRemote) {
        const synchronized = await activePersonalizationRepository.synchronize(
          scope,
        );
        personalization = synchronized.preferences;
      }
      if (!active) {
        return;
      }
      setState(previous =>
        previous.status === 'ready' &&
        previous.resources.personalizationRepository ===
          activePersonalizationRepository &&
        previous.resources.personalizationScope.layout === layout
          ? {...previous, personalization}
          : previous,
      );
    });
    writeTail.current = run.catch(() => undefined);
    return () => {
      active = false;
    };
  }, [
    activePersonalizationHasRemote,
    activePersonalizationNightscoutSourceId,
    activePersonalizationProductUserId,
    activePersonalizationRepository,
    activePersonalizationWorkspaceId,
    layout,
  ]);

  const savePersonalization = useCallback(
    (change: ProductPersonalizationChange): Promise<void> => {
      if (state.status !== 'ready') {
        return Promise.reject(new Error('Personalization is not ready.'));
      }
      const currentState = state;
      const scopeToken = bootstrapScopeTokenRef.current;
      const repository = currentState.resources.personalizationRepository;
      const scope = currentState.resources.personalizationScope;
      const matchesScope = (candidate: BootstrapState): boolean =>
        bootstrapScopeTokenRef.current === scopeToken &&
        candidate.status === 'ready' &&
        candidate.resources.personalizationRepository === repository &&
        candidate.resources.personalizationScope.productUserId ===
          scope.productUserId &&
        candidate.resources.personalizationScope.workspaceId ===
          scope.workspaceId &&
        candidate.resources.personalizationScope.nightscoutSourceId ===
          scope.nightscoutSourceId &&
        candidate.resources.personalizationScope.layout === scope.layout;
      return queueBrowserPersonalizationSave({
        repository,
        scope,
        change,
        writeTail,
        revision: personalizationWriteRevision,
        isCurrentScope: () => matchesScope(personalizationHostState.current),
        publish: persisted => {
          setState(previous =>
            matchesScope(previous) && previous.status === 'ready'
              ? {...previous, personalization: persisted}
              : previous,
          );
        },
      });
    },
    [state],
  );

  const setAiEnabled = useCallback(
    async (enabled: boolean) => {
      if (state.status !== 'ready') {
        return;
      }
      const uid = state.resources.scope.productUserId;
      const marker: ConnectionMarker = {
        schemaVersion: 1,
        nightscout: state.resources.nightscout,
        aiConfigured: state.resources.aiConfigured,
        aiEnabled: enabled,
      };
      await state.resources.keyValueStore.setItem(
        markerKey(uid),
        JSON.stringify(marker),
      );
      setState(previous =>
        previous.status === 'ready'
          ? {
              ...previous,
              resources: {...previous.resources, aiEnabled: enabled},
            }
          : previous,
      );
    },
    [state],
  );

  const copy = COPY[locale];
  const signedIn = authSnapshot.status === 'signed-in';
  const sessionMismatch =
    state.status === 'ready' &&
    !(signedIn
      ? state.resources.scope.productUserId === authSnapshot.identity.uid
      : state.resources.api === undefined);
  const sessionReady = state.status === 'ready' && !sessionMismatch;
  const readyResources = sessionReady ? state.resources : undefined;

  return (
    <PrivacyControlsContext.Provider
      value={{openPrivacy: () => setPrivacyOpen(true)}}>
      <div className="web-app" dir={locale === 'he' ? 'rtl' : 'ltr'}>
        <header className="web-status-bar">
          <div className="web-brand-block">
            <strong>{copy.appName}</strong>
            <span className="web-local-badge">{copy.local}</span>
            <span
              className={`web-sync-badge ${
                signedIn ? authSnapshot.connection : 'local'
              }`}>
              {signedIn
                ? authSnapshot.connection === 'online'
                  ? copy.connected
                  : copy.offline
                : copy.localOnly}
            </span>
          </div>
          <div className="web-account">
            <button type="button" onClick={() => setPrivacyOpen(true)}>
              {locale === 'he' ? 'פרטיות והמידע שלך' : 'Privacy and your data'}
            </button>
            {CONFIG_RESULT.ok && auth ? (
              signedIn ? (
                <>
                  <span className="web-account-label">
                    {copy.signedInAs}{' '}
                    {authSnapshot.identity.displayName ??
                      authSnapshot.identity.email}
                  </span>
                  <button onClick={() => setPanelOpen(true)} type="button">
                    {copy.connections}
                  </button>
                  <button
                    className="secondary"
                    onClick={() => {
                      disableGoogleAutoSelect();
                      auth
                        .signOut()
                        .catch(error =>
                          setAuthError(
                            error instanceof Error
                              ? error.message
                              : 'Sign-out failed.',
                          ),
                        );
                    }}
                    type="button">
                    {copy.signOut}
                  </button>
                </>
              ) : (
                <GoogleSignInButton
                  clientId={CONFIG_RESULT.value.googleClientId}
                  locale={locale}
                  onCredential={credential =>
                    auth.signInWithGoogleCredential(credential)
                  }
                  onError={setAuthError}
                />
              )
            ) : null}
          </div>
          <div className="web-language" aria-label="Language">
            <button
              aria-pressed={locale === 'he'}
              className={locale === 'he' ? 'selected' : undefined}
              onClick={() => setLocale('he')}
              type="button">
              {copy.hebrew}
            </button>
            <button
              aria-pressed={locale === 'en'}
              className={locale === 'en' ? 'selected' : undefined}
              onClick={() => setLocale('en')}
              type="button">
              {copy.english}
            </button>
          </div>
          {!CONFIG_RESULT.ok ? (
            <p className="web-limitations">{copy.cloudMissing}</p>
          ) : null}
          {authError ? (
            <p className="web-auth-message" role="alert">
              {authError}
            </p>
          ) : null}
        </header>

        <main className="web-product-root">
          {deletionRecoveryOwner ||
          privacyOpen ||
          (privacyUid &&
            privacyReady &&
            (privacyState.consent === null || privacyState.deleting)) ? (
            <PrivacyView
              locale={locale}
              runtime={privacyRuntime}
              readOnly={!privacyUid && !deletionRecoveryOwner}
            />
          ) : !privacyReady || state.status === 'loading' || sessionMismatch ? (
            <div className="web-state">{copy.loading}</div>
          ) : state.status === 'error' ? (
            <div className="web-state" role="alert">
              <strong>{copy.failed}</strong>
              <span>{state.message}</span>
              <button
                onClick={() => setBootstrapAttempt(attempt => attempt + 1)}
                type="button">
                {copy.retry}
              </button>
            </div>
          ) : (
            <Suspense
              fallback={<div className="web-state">{copy.loading}</div>}>
              <BrowserProduct
                {...(authSnapshot.status === 'signed-in'
                  ? {authConnection: authSnapshot.connection}
                  : {})}
                key={`${state.resources.scope.productUserId}:${state.resources.scope.workspaceId}:${state.resources.scope.nightscoutSourceId}`}
                layout={layout as PersonalizationLayout}
                locale={locale}
                openConnections={() => setPanelOpen(true)}
                savePersonalization={savePersonalization}
                setAiEnabled={setAiEnabled}
                setLocale={setLocale}
                state={state}
              />
            </Suspense>
          )}
        </main>
        {privacyCloud && panelOpen && readyResources?.api ? (
          <ConnectionPanel
            aiConfigured={readyResources.aiConfigured}
            api={readyResources.api}
            locale={locale}
            nightscout={readyResources.nightscout}
            onChanged={() => {
              // Invalidate in-flight data and model calls while the panel remains open.
              bootstrapScopeTokenRef.current += 1;
              connectionsChanged.current = true;
            }}
            onClose={() => {
              setPanelOpen(false);
              if (connectionsChanged.current) {
                connectionsChanged.current = false;
                setConnectionRevision(revision => revision + 1);
              }
            }}
          />
        ) : null}
      </div>
    </PrivacyControlsContext.Provider>
  );
};
