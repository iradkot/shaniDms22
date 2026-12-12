import type {
  AlertDeliveryMode,
  AlertRuleInput,
  PredictedLowMinutes,
  AlertRulesRepository,
  UpdateCenterRepository,
  UpdateDeepLinkDescriptor,
} from '../../modules/alerts';
import type {DestinationLocale} from '../destinations';

export interface UpdateCenterModuleRuntime {
  readonly repository: UpdateCenterRepository;
  readonly onOpenDeepLink?: (descriptor: UpdateDeepLinkDescriptor) => void;
}

export interface PredictedLowAlertSettings {
  readonly minutes: PredictedLowMinutes | undefined;
  readonly loadError: boolean;
  readonly retry: () => void;
  readonly setMinutes: (minutes: PredictedLowMinutes) => Promise<void>;
}

export interface AlertRulesModuleRuntime {
  readonly repository: AlertRulesRepository;
  /** Optional host-provided AI capability. Interpreting a draft never saves it. */
  readonly interpreter?: AlertRuleDraftInterpreter;
  /** Device-local delivery preference. Phone settings can still override it. */
  readonly deliveryMode?: AlertDeliveryMode;
  readonly deliveryModeReady?: boolean;
  readonly deliveryModeLoadError?: boolean;
  readonly retryDeliveryMode?: () => void;
  readonly predictedLow?: PredictedLowAlertSettings;
  readonly setDeliveryMode?: (mode: AlertDeliveryMode) => Promise<void>;
  /** Present only where alerts can ring like an alarm clock (Android). */
  readonly alarm?: AlertAlarmRuntime;
  /** Present only where alerts are checked in the background (Android). */
  readonly backgroundMonitoring?: AlertBackgroundMonitoringRuntime;
}

export interface AlertAlarmRuntime {
  /** Display name of the chosen sound. Undefined while it loads. */
  readonly soundName?: string;
  /** Opens the phone's sound picker. Resolves after the person chooses or cancels. */
  readonly chooseSound: () => Promise<void>;
  /** Plays the chosen sound for a few seconds at alarm volume. */
  readonly testSound: () => void;
}

export type AlertBackgroundCheckId =
  | 'notifications'
  | 'battery'
  | 'exact-alarms';

export interface AlertBackgroundMonitoringRuntime {
  /** Whether each phone setting allows background alerts. Undefined while loading. */
  readonly checks?: Readonly<Record<AlertBackgroundCheckId, boolean>>;
  /** Opens the system screen or prompt that fixes one setting. */
  readonly fix: (check: AlertBackgroundCheckId) => Promise<void>;
}

export interface AlertRuleDraftInterpreter {
  readonly availability: 'ready' | 'disabled' | 'missing-credentials';
  readonly interpret: (
    text: string,
    locale: DestinationLocale,
  ) => Promise<AlertRuleInput>;
  readonly onOpenSettings?: () => void;
}

/** Host capabilities required by the two rebuilt Alerts destinations. */
export interface AlertsModuleRuntime {
  readonly updateCenter: UpdateCenterModuleRuntime;
  readonly alertRules: AlertRulesModuleRuntime;
}
