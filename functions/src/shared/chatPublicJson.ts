import {isPublicHostname} from './publicHostname';

// Shared by the settings validator and the authenticated proxy. The user
// supplies one complete URL. No path or parameter ever comes from the model.
const opaque =
  /[A-Za-z0-9]{24,}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|\d{8,}|\b(?:sk|ghp|gho|github_pat|AIza)[_-][\w-]+/i;
const secret =
  /(?:api[ _-]?key|(?:^|\/)(?:auth|key|users?|patients?)(?:\/|$)|token|password|passwd|credential|bearer|authorization|signature|session|secret|cookie|private[-_]?key)/i;

export const isPublicSourceLabel = (text: string): boolean =>
  /^[a-zA-Z0-9\u05d0-\u05ea .-]{1,50}$/.test(text) &&
  /[a-zA-Z\u05d0-\u05ea]/.test(text) &&
  !opaque.test(text) &&
  !secret.test(text) &&
  !/\d[\d -]{7,}\d/.test(text);

export const publicJsonUrl = (raw: unknown): string | undefined => {
  if (typeof raw !== 'string') {
    return undefined;
  }
  const value = raw.trim();
  // A deliberately narrow grammar also excludes userinfo, ports, escaped
  // characters, fragments, query strings, IP literals and path traversal.
  if (
    value.length > 512 ||
    !/^https:\/\/[a-z0-9.-]+(?:\/[a-z0-9._~-]{0,64})*$/i.test(value) ||
    opaque.test(value) ||
    secret.test(value) ||
    /\/\.{1,2}(?:\/|$)/.test(value)
  ) {
    return undefined;
  }
  try {
    const url = new URL(value);
    if (!isPublicHostname(url.hostname)) {
      return undefined;
    }
    return url.toString();
  } catch {
    return undefined;
  }
};

const identifyingKey =
  /(?:^id$|[ _-]id$|uid$|email|phone|mobile|name|birth|address|contact|user|patient|owner|device|account|identif|passport|location|latitude|longitude|^lat$|^lon$|^lng$|header|password|^key$|auth|url|href|link|notes?|comment|message|__proto__|constructor|prototype|שם|טלפון|כתובת|סיסמה|מזהה|דוא[״"]?ל|זהות)/;
const isoDate =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const sensitiveValue =
  /[@<>]|:\/\/|\+?\d[\d ()-]{7,}\d|[\u202a-\u202e\u2066-\u2069]/;

// Endpoints are explicitly public. These checks are defence in depth for
// common identifiers and credentials, not a general anonymization service.
export const filterPublicJson = (value: unknown) => {
  let remaining = 4500;
  let nodes = 200;
  let partial = false;
  const omitted = () => {
    partial = true;
    return null;
  };
  const visit = (input: unknown, depth: number): unknown => {
    if (depth > 5 || --nodes < 0 || remaining <= 0) {
      return omitted();
    }
    if (typeof input === 'string') {
      if (
        input.length > 180 ||
        input.length > remaining ||
        (!isoDate.test(input) &&
          (sensitiveValue.test(input) ||
            secret.test(input) ||
            opaque.test(input)))
      ) {
        return omitted();
      }
      remaining -= input.length;
      return input;
    }
    if (input === null || typeof input === 'boolean') {
      return input;
    }
    if (typeof input === 'number') {
      return Number.isFinite(input) ? input : omitted();
    }
    if (Array.isArray(input)) {
      const length = Math.min(input.length, 36, nodes);
      if (length < input.length) {
        partial = true;
      }
      return input.slice(0, length).map(item => visit(item, depth + 1));
    }
    if (typeof input !== 'object') {
      return omitted();
    }
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(input)) {
      if (nodes <= 0 || remaining < key.length) {
        partial = true;
        break;
      }
      if (
        !/^[a-zA-Z0-9_\u05d0-\u05ea .-]{1,48}$/.test(key) ||
        identifyingKey.test(key.toLowerCase()) ||
        /(?:Id|ID)$/.test(key) ||
        opaque.test(key) ||
        secret.test(key)
      ) {
        partial = true;
        continue;
      }
      remaining -= key.length;
      result[key] = visit(item, depth + 1);
    }
    return result;
  };
  return {data: visit(value, 0), partial};
};
