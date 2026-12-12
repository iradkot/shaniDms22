import {isRecord} from '../../../modules/shared/values';
// Alert documents accept only JSON values. Journal cursors also need nanosecond timestamps.
type TimestampDecoder = (value: string) => object | undefined;

const decodeValue = (
  untrusted: unknown,
  decodeTimestamp?: TimestampDecoder,
): unknown => {
  if (!isRecord(untrusted)) {
    throw new Error('Firestore value is invalid.');
  }
  if ('nullValue' in untrusted) {
    return null;
  }
  if (typeof untrusted.booleanValue === 'boolean') {
    return untrusted.booleanValue;
  }
  if (typeof untrusted.stringValue === 'string') {
    return untrusted.stringValue;
  }
  if (typeof untrusted.integerValue === 'string') {
    const value = Number(untrusted.integerValue);
    if (!Number.isSafeInteger(value)) {
      throw new Error('Firestore integer is invalid.');
    }
    return value;
  }
  if (
    typeof untrusted.doubleValue === 'number' &&
    Number.isFinite(untrusted.doubleValue)
  ) {
    return untrusted.doubleValue;
  }
  if (decodeTimestamp && typeof untrusted.timestampValue === 'string') {
    const value = decodeTimestamp(untrusted.timestampValue);
    if (!value) {
      throw new Error('Firestore timestamp is invalid.');
    }
    return value;
  }
  if (isRecord(untrusted.arrayValue)) {
    const values = untrusted.arrayValue.values;
    if (values === undefined) {
      return [];
    }
    if (!Array.isArray(values)) {
      throw new Error('Firestore array is invalid.');
    }
    return values.map(value => decodeValue(value, decodeTimestamp));
  }
  if (isRecord(untrusted.mapValue)) {
    return decodeFirestoreFields(untrusted.mapValue.fields, decodeTimestamp);
  }
  throw new Error('Firestore value type is unsupported.');
};

export const decodeFirestoreFields = (
  untrusted: unknown,
  decodeTimestamp?: TimestampDecoder,
): Record<string, unknown> => {
  if (untrusted === undefined) {
    return {};
  }
  if (!isRecord(untrusted)) {
    throw new Error('Firestore fields are invalid.');
  }
  return Object.fromEntries(
    Object.entries(untrusted).map(([key, value]) => [
      key,
      decodeValue(value, decodeTimestamp),
    ]),
  );
};
