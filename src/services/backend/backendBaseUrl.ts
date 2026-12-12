import {getApp} from '@react-native-firebase/app';
import {NATIVE_RUNTIME_CONFIG} from 'app/platform/native/runtimeConfig';

type RuntimeGlobals = typeof globalThis & {
  __SHANIDMS_BACKEND_URL__?: string;
  process?: {env?: Readonly<Record<string, string | undefined>>};
};

const firebaseFunctionsBaseUrl = (): string | undefined => {
  try {
    const projectId = getApp().options.projectId?.trim();
    if (!projectId || !/^[a-z][a-z0-9-]{4,61}[a-z0-9]$/.test(projectId)) {
      return undefined;
    }
    return `https://us-central1-${projectId}.cloudfunctions.net/shaniApi`;
  } catch {
    return undefined;
  }
};

export const defaultBackendBaseUrl = (): string => {
  const globals = globalThis as RuntimeGlobals;
  return (
    NATIVE_RUNTIME_CONFIG.backendBaseUrl ??
    globals.__SHANIDMS_BACKEND_URL__ ??
    globals.process?.env?.SHANIDMS_BACKEND_URL ??
    firebaseFunctionsBaseUrl() ??
    ''
  );
};

export function normalizeBackendBaseUrl(
  raw: string,
  invalid: (reason: string) => Error,
): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) throw invalid('is not configured');
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw invalid('URL is invalid');
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !local) throw invalid('must use HTTPS');
  return trimmed;
}
