/** Local browser lists use a v1 envelope. Each repository validates its own items. */
export const decodeLocalList = <T>(
  raw: string | null,
  field: 'items' | 'rules',
  decode: (items: unknown[]) => readonly T[],
): readonly T[] => {
  if (raw === null) {
    return [];
  }
  try {
    const value: unknown = JSON.parse(raw);
    if (
      typeof value !== 'object' ||
      value === null ||
      Array.isArray(value) ||
      !('schemaVersion' in value) ||
      value.schemaVersion !== 1
    ) {
      return [];
    }
    const items = (value as Record<string, unknown>)[field];
    return Array.isArray(items) ? decode(items) : [];
  } catch {
    return [];
  }
};
