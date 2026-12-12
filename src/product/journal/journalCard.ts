import type {MealSnapshot, ActivitySnapshot} from '../../modules/journal';
import type {JournalPresentationLocale} from './presentJournalError';

export interface JournalCardStatus {
  readonly linkedRecordsLabel?: string;
  readonly syncLabel: string;
  readonly syncTone: 'neutral' | 'attention' | 'warning';
}

const STATUS = {
  local_only: {en: 'Saved on this device', he: 'נשמר במכשיר', tone: 'neutral'},
  pending: {en: 'Waiting to sync', he: 'ממתין לסנכרון', tone: 'attention'},
  syncing: {en: 'Syncing', he: 'מסתנכרן', tone: 'attention'},
  synced: {en: 'Synced', he: 'סונכרן', tone: 'neutral'},
  failed: {
    en: 'Sync needs attention',
    he: 'הסנכרון דורש תשומת לב',
    tone: 'warning',
  },
  conflict: {en: 'Edit conflict', he: 'יש התנגשות בעריכה', tone: 'warning'},
} as const;

export function journalCardStatus(
  entry: Pick<MealSnapshot | ActivitySnapshot, 'syncState' | 'externalLinks'>,
  locale: JournalPresentationLocale,
): JournalCardStatus {
  const state = STATUS[entry.syncState.kind];
  const count = entry.externalLinks.length;
  const status = {syncLabel: state[locale], syncTone: state.tone};
  if (count === 0) {
    return status;
  }
  return {
    ...status,
    linkedRecordsLabel:
      locale === 'he'
        ? `${count} ${
            count === 1 ? 'רשומה חיצונית מקושרת' : 'רשומות חיצוניות מקושרות'
          }`
        : `${count} linked external ${count === 1 ? 'record' : 'records'}`,
  };
}
