import {isRecord} from '../../../modules/shared/values';
import type {
  DestinationRegistry,
  DestinationRuntimeContext,
} from '../../../product/destinations';
import {
  CORE_DESTINATION_IDS,
  createStoredDestinationTarget,
  resolveDestinationTarget,
} from '../../../product/destinations';
import {isMealShortcut} from '../../../product/meals/mealShortcut';
import {
  createDestinationRequest,
  DestinationRequestValidationError,
} from '../../../product/shell';
import type {
  DestinationFocus,
  ProductNavigationIntent,
} from '../../../product/shell';

type UnknownRecord = Readonly<Record<string, unknown>>;

export interface NativeProductNavigationIntentPayload {
  readonly id: string;
  readonly destinationId: string;
  readonly mealShortcut?: ProductNavigationIntent['mealShortcut'];
  readonly options?: {
    readonly workspaceId?: string;
    readonly focus?: DestinationFocus;
  };
}

const hasOnlyKeys = (value: UnknownRecord, keys: readonly string[]): boolean =>
  Object.keys(value).every(key => keys.includes(key));

const validId = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.trim().length > 0 &&
  value.trim().length <= 512;

const defaultIntentId = (): string =>
  `product-intent-${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;

export const createNativeProductNavigationIntent = (
  destinationId: string,
  options: NativeProductNavigationIntentPayload['options'] = {},
  createId: () => string = defaultIntentId,
): NativeProductNavigationIntentPayload => ({
  id: createId(),
  destinationId,
  ...(Object.keys(options).length === 0 ? {} : {options}),
});

/** Strictly validates untrusted OS/navigation params before opening Product UI. */
export const decodeNativeProductNavigationIntent = (
  value: unknown,
  registry: DestinationRegistry,
  runtime: DestinationRuntimeContext,
): ProductNavigationIntent | undefined => {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, ['id', 'destinationId', 'options', 'mealShortcut']) ||
    !validId(value.id) ||
    !validId(value.destinationId) ||
    (value.mealShortcut !== undefined &&
      (runtime.platform !== 'ios' ||
        value.destinationId !== CORE_DESTINATION_IDS.meals ||
        value.options !== undefined ||
        !isMealShortcut(value.mealShortcut)))
  ) {
    return undefined;
  }
  const resolved = resolveDestinationTarget(
    registry,
    createStoredDestinationTarget(value.destinationId.trim()),
    undefined,
    runtime,
  );
  if (resolved.status !== 'available') {
    return undefined;
  }
  try {
    return {
      id: value.id.trim(),
      request: createDestinationRequest(resolved, value.options ?? {}),
      ...(value.mealShortcut === undefined
        ? {}
        : {mealShortcut: value.mealShortcut}),
    };
  } catch (error) {
    if (error instanceof DestinationRequestValidationError) {
      return undefined;
    }
    throw error;
  }
};
