export {sha256Hex, utf8Bytes} from '../../shared/sha256';

const canonicalValue = (value: unknown): unknown => {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error('Canonical JSON cannot contain non-finite numbers.');
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalValue);
  }
  if (typeof value === 'object') {
    const source = value as Readonly<Record<string, unknown>>;
    return Object.keys(source)
      .sort()
      .reduce<Record<string, unknown>>((result, key) => {
        const item = source[key];
        if (item === undefined) {
          throw new Error('Canonical JSON cannot contain undefined values.');
        }
        result[key] = canonicalValue(item);
        return result;
      }, {});
  }
  throw new Error('Canonical JSON contains an unsupported value.');
};

export const canonicalJson = (value: unknown): string =>
  JSON.stringify(canonicalValue(value));
