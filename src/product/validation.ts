export interface ValidationIssue {
  readonly path: string;
  readonly message: string;
}

export type SafeParseResult<T> =
  | {readonly success: true; readonly value: T}
  | {readonly success: false; readonly issues: readonly ValidationIssue[]};

export const isOneOf = <T extends string>(
  value: unknown,
  values: readonly T[],
): value is T => typeof value === 'string' && values.includes(value as T);

export const rejectUnknownKeys = (
  value: Record<string, unknown>,
  allowed: readonly string[],
  path: string,
  issues: ValidationIssue[],
) => {
  Object.keys(value).forEach(key => {
    if (!allowed.includes(key)) {
      issues.push({path: `${path}.${key}`, message: 'Unknown field'});
    }
  });
};

export const prefixIssue = (
  issue: ValidationIssue,
  sourceRoot: string,
  targetRoot: string,
): ValidationIssue => ({
  path:
    issue.path === sourceRoot
      ? targetRoot
      : issue.path.replace(sourceRoot, targetRoot),
  message: issue.message,
});
