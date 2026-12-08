export const ALERT_DELIVERY_MODES = [
  'alarm',
  'sound-and-vibrate',
  'vibrate-only',
  'silent',
] as const;

/**
 * Device-local delivery behavior shared by all glucose alert rules.
 *
 * `alarm` rings like an alarm clock (alarm volume, ignores the ringer's silent
 * mode) until stopped. Only platforms that can ring that way offer it.
 */
export type AlertDeliveryMode = (typeof ALERT_DELIVERY_MODES)[number];

export const DEFAULT_ALERT_DELIVERY_MODE: AlertDeliveryMode =
  'sound-and-vibrate';
