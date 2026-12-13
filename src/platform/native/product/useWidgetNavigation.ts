import {useEffect} from 'react';
import {
  AppState,
  DeviceEventEmitter,
  NativeModules,
  Platform,
} from 'react-native';
import {startOfLocalDay} from '../../../modules/shared/localDay';
import {CORE_DESTINATION_IDS} from '../../../product/destinations';
import {isMealShortcut} from '../../../product/meals/mealShortcut';
import {
  createNativeProductNavigationIntent,
  type NativeProductNavigationIntentPayload,
} from './productNavigationIntent';

interface WidgetBridge {
  consumeWidgetDestination?: () => Promise<unknown>;
}

// Accept only the launcher's fixed destinations. Never accept a route, date,
// workspace, or health data from the OS.
const widgetIntent = (destination: unknown) => {
  switch (destination) {
    case 'day-graph':
    case 'daily-overview':
      return createNativeProductNavigationIntent(
        destination === 'day-graph'
          ? CORE_DESTINATION_IDS.dayGraph
          : CORE_DESTINATION_IDS.dailyOverview,
        {focus: {kind: 'day', dayStartMs: startOfLocalDay(Date.now())}},
      );
    case 'meals':
      return createNativeProductNavigationIntent(CORE_DESTINATION_IDS.meals);
    case 'settings':
      return createNativeProductNavigationIntent(CORE_DESTINATION_IDS.settings);
    default:
      return Platform.OS === 'ios' && isMealShortcut(destination)
        ? {
            ...createNativeProductNavigationIntent(CORE_DESTINATION_IDS.meals),
            mealShortcut: destination,
          }
        : undefined;
  }
};

/** Wait for the authenticated product host, after the startup navigation reset. */
export function useWidgetNavigation(
  userId: string | undefined,
  open: (intent: NativeProductNavigationIntentPayload) => void,
) {
  useEffect(() => {
    if (!userId) {
      return;
    }
    const bridge: WidgetBridge | undefined =
      Platform.OS === 'ios'
        ? NativeModules.ShaniWidgets
        : Platform.OS === 'android'
        ? NativeModules.GlucoseLiveModule
        : undefined;
    if (!bridge?.consumeWidgetDestination) {
      return;
    }
    let active = true;
    let pending = Promise.resolve();
    // A resume and a new intent can coincide. Serialize one-shot reads, and
    // discard responses if the host unmounts or the account changes.
    const consume = () => {
      pending = pending
        .then(async () => {
          if (!active) {
            return;
          }
          const intent = widgetIntent(
            await bridge.consumeWidgetDestination?.(),
          );
          if (active && intent) {
            open(intent);
          }
        })
        .catch(() => {
          // A missing native launch must leave the current screen usable.
        });
    };
    const widget = DeviceEventEmitter.addListener(
      'widgetDestinationChanged',
      consume,
    );
    const app = AppState.addEventListener('change', state => {
      if (state === 'active') {
        consume();
      }
    });
    consume();
    return () => {
      active = false;
      widget.remove();
      app.remove();
    };
  }, [userId, open]);
}
