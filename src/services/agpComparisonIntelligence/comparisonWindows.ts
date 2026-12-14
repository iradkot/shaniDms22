import type {AgpTimeWindow} from './types';

export const AGP_COMPARISON_WINDOWS: AgpTimeWindow[] = [
  {
    key: 'overnight',
    labelHe: 'לילה',
    labelEn: 'Overnight',
    startMinute: 0,
    endMinute: 360,
  },
  {
    key: 'morning',
    labelHe: 'בוקר מוקדם',
    labelEn: 'Early morning',
    startMinute: 360,
    endMinute: 600,
  },
  {
    key: 'breakfast',
    labelHe: 'אחרי ארוחת בוקר',
    labelEn: 'After breakfast',
    startMinute: 600,
    endMinute: 720,
  },
  {
    key: 'midday',
    labelHe: 'צהריים',
    labelEn: 'Midday',
    startMinute: 720,
    endMinute: 960,
  },
  {
    key: 'afternoon',
    labelHe: 'אחר הצהריים',
    labelEn: 'Afternoon',
    startMinute: 960,
    endMinute: 1080,
  },
  {
    key: 'evening',
    labelHe: 'ערב',
    labelEn: 'Evening',
    startMinute: 1080,
    endMinute: 1320,
  },
  {
    key: 'bedtime',
    labelHe: 'לפני שינה',
    labelEn: 'Bedtime',
    startMinute: 1320,
    endMinute: 1440,
  },
];
