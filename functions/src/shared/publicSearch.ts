import {isPublicHostname} from './publicHostname';

/** Shared by both clients and the proxy. This filter is only a backstop:
 * always review the exact public keywords before searching. */
export const publicSearchQuery = (input: unknown): string | null => {
  if (typeof input !== 'string' || input.length > 160) {
    return null;
  }
  const query = input.trim().replace(/ +/g, ' ');
  if (
    query.length < 3 ||
    !/[a-zא-ת]/i.test(query) ||
    !/^[a-zא-ת0-9 -]+$/i.test(query) ||
    /(?:^|[ -])(?:i|my|mine|me|our|we|name|address|dob|phone|email|patient|id|password|secret|token|bearer|key|sk|אני|שלי|שלנו|שמי|לי|כתובת|טלפון|סיסמה|מפתח|מטופל|מטופלת)(?:[ -]|$)/i.test(
      query,
    ) ||
    query.split(/[ -]/).some(word => word.length > 24)
  ) {
    return null;
  }
  // Allow common product names and published years but no free numeric values,
  // quantities, identifiers, dates, or individual readings.
  const otherWords = query.replace(
    /(^| )(?:type[ -]?[12]|סוג [12]|t[12]d|(?:hb)?a1c|g[67]|libre [23]|omnipod 5|20[12][0-9])(?= |$)/gi,
    ' ',
  );
  return /[0-9]/.test(otherWords) ? null : query;
};

export interface PublicSearchResult {
  readonly text: string;
  readonly sources: readonly {readonly title: string; readonly url: string}[];
}

export const isPublicCitationUrl = (value: unknown): value is string => {
  if (
    typeof value !== 'string' ||
    value.length > 2048 ||
    !/^https:\/\//i.test(value) ||
    /[\s\\\u0000-\u001f\u007f]/.test(value)
  ) {
    return false;
  }
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      isPublicHostname(url.hostname)
    );
  } catch {
    return false;
  }
};
