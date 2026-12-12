import {NativeModules} from 'react-native';

type E2EConfigNativeModule = {
  isE2E?: boolean;
  appLanguage?: unknown;
};

const nativeConfig = (
  NativeModules as unknown as {E2EConfig?: E2EConfigNativeModule}
)?.E2EConfig;
const nativeIsE2E = Boolean(nativeConfig?.isE2E);
const nativeLanguage = nativeConfig?.appLanguage;

export const e2eAppLanguage =
  nativeIsE2E && (nativeLanguage === 'he' || nativeLanguage === 'en')
    ? nativeLanguage
    : undefined;

const envIsE2E =
  (
    globalThis as typeof globalThis & {
      process?: {env?: Readonly<Record<string, string | undefined>>};
    }
  ).process?.env?.E2E === 'true';

/**
 * True when the app is running in E2E mode.
 *
 * Primary source is native (`BuildConfig.E2E`) exposed via `NativeModules.E2EConfig.isE2E`.
 * We also allow a limited env fallback for local tooling.
 */
export const isE2E = nativeIsE2E || envIsE2E;
