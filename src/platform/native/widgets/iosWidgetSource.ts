import {NativeModules, Platform} from 'react-native';
import {
  getNightscoutBaseUrl,
  getNightscoutConfigurationRevision,
  getNightscoutOwnerUserId,
  type NightscoutAxiosConfig,
} from '../../../api/shaniNightscoutInstances';
import {createNightscoutCacheScope} from '../../../services/nightscoutCacheScope';

interface SourceBridge {
  configureSource: (
    baseUrl: string,
    credential: string,
    scope: string,
    revision: number,
  ) => void;
  clearSnapshot: () => Promise<void>;
}

const bridge = (): SourceBridge | undefined =>
  Platform.OS === 'ios' ? NativeModules.ShaniWidgets : undefined;

// All sources share one widget Keychain item. Never allow a signed-out profile,
// a different transport or an uncredentialed public endpoint to take it.
export function configureIOSWidgetSource(config: NightscoutAxiosConfig): void {
  const widgets = bridge();
  if (!widgets) {
    return;
  }
  const owner = getNightscoutOwnerUserId();
  const credential = config.accessToken || config.apiSecretSha1;
  const scope = createNightscoutCacheScope(config.baseUrl, owner);
  if (
    !owner ||
    owner !== config.ownerUserId ||
    !scope ||
    !credential ||
    config.baseUrl !== getNightscoutBaseUrl()
  ) {
    clearIOSWidgetSource();
    return;
  }
  widgets.configureSource(
    config.baseUrl,
    credential,
    scope.sourceIdentity,
    getNightscoutConfigurationRevision(),
  );
}

export async function deleteIOSWidgetSource(): Promise<void> {
  await bridge()?.clearSnapshot();
}

export function clearIOSWidgetSource(): void {
  // Account deletion uses the acknowledged form above and retries on failure.
  deleteIOSWidgetSource().catch(() => undefined);
}
