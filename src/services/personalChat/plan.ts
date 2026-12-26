import {MAX_MEMORY_NOTE_LENGTH} from '../../modules/ai/domain/recommendations';
import {isRecord} from '../../modules/shared/values';
import type {ChatDataRequest} from './data';

export type ChatRead =
  | {kind: 'review'; days: number}
  | ChatDataRequest
  | {kind: 'insight'; name: string; days: number}
  | {kind: 'api'; id: string};

const parseRead = (value: unknown): ChatRead | undefined => {
  if (!isRecord(value)) {
    return;
  }
  const {kind, startDate, endDate, name, days, id} = value;
  switch (kind) {
    case 'review':
      return typeof days === 'number' &&
        Number.isInteger(days) &&
        days >= 1 &&
        days <= 30
        ? {kind, days}
        : undefined;
    case 'compare':
    case 'summary':
    case 'events':
      if (
        typeof startDate === 'string' &&
        typeof endDate === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(startDate) &&
        /^\d{4}-\d{2}-\d{2}$/.test(endDate)
      ) {
        return {kind, startDate, endDate};
      }
      return;
    case 'insight':
      if (
        typeof name === 'string' &&
        /^[a-z]{1,32}$/.test(name) &&
        typeof days === 'number' &&
        Number.isInteger(days) &&
        days >= 1 &&
        days <= 30
      ) {
        return {kind, name, days};
      }
      return;
    case 'api':
      return typeof id === 'string' && /^[a-zA-Z0-9_-]{1,60}$/.test(id)
        ? {kind, id}
        : undefined;
    default:
      return;
  }
};

/** Decode only a small read vocabulary. A model cannot supply a URL, method, headers or arbitrary arguments. */
export function parsePlan(text: string) {
  if (text.length > 4096) {
    return;
  }
  let value: unknown;
  try {
    value = JSON.parse(
      text
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/, ''),
    );
  } catch {
    return;
  }
  if (
    !isRecord(value) ||
    !Array.isArray(value.reads) ||
    value.reads.length > 4
  ) {
    return;
  }
  const unique = new Map<string, ChatRead>();
  for (const item of value.reads) {
    const read = parseRead(item);
    if (!read) {
      return;
    }
    unique.set(JSON.stringify(read), read);
  }
  return {
    reads: [...unique.values()],
    webQuery: value.webQuery,
    ...(typeof value.memoryQuote === 'string' &&
    value.memoryQuote.length <= MAX_MEMORY_NOTE_LENGTH
      ? {memoryQuote: value.memoryQuote}
      : {}),
  };
}
