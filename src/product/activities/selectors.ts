import type {ActivitySnapshot} from '../../modules/journal';
import {
  journalCardStatus,
  type JournalCardStatus,
} from '../journal/journalCard';

export type ActivitiesLocale = 'en' | 'he';

export interface ActivityCardViewModel extends JournalCardStatus {
  readonly id: ActivitySnapshot['id'];
  readonly title: string;
  readonly timeLabel: string;
  readonly stateLabel: string;
  readonly durationLabel?: string;
  readonly intensityLabel?: string;
  readonly ongoing: boolean;
  readonly tags: readonly string[];
  readonly source: ActivitySnapshot;
}

const COPY = {
  en: {
    categories: {
      walking: 'Walking',
      running: 'Running',
      cycling: 'Cycling',
      strength: 'Strength',
      swimming: 'Swimming',
      sport: 'Sport',
      other: 'Activity',
    },
    intensities: {
      very_low: 'Very light',
      low: 'Light',
      medium: 'Medium',
      high: 'High',
      very_high: 'Very high',
    },
    ongoing: 'In progress',
    finished: 'Finished',
    duration: (minutes: number) => `${minutes} min`,
  },
  he: {
    categories: {
      walking: 'הליכה',
      running: 'ריצה',
      cycling: 'רכיבה',
      strength: 'אימון כוח',
      swimming: 'שחייה',
      sport: 'ספורט',
      other: 'פעילות',
    },
    intensities: {
      very_low: 'קלילה מאוד',
      low: 'קלילה',
      medium: 'בינונית',
      high: 'גבוהה',
      very_high: 'גבוהה מאוד',
    },
    ongoing: 'בתהליך',
    finished: 'הסתיימה',
    duration: (minutes: number) => `${minutes} דק׳`,
  },
} as const;

export const selectActivityCard = (
  activity: ActivitySnapshot,
  locale: ActivitiesLocale,
  formatTime: (timestamp: number) => string,
  now: number,
): ActivityCardViewModel => {
  const copy = COPY[locale];
  const ongoing = activity.endedAt === undefined;
  const elapsedUntil = activity.endedAt ?? Math.max(now, activity.startedAt);
  const minutes = Math.max(
    0,
    Math.round((elapsedUntil - activity.startedAt) / 60_000),
  );

  return {
    id: activity.id,
    title:
      activity.category === 'other' && activity.customName
        ? activity.customName
        : copy.categories[activity.category],
    timeLabel: formatTime(activity.startedAt),
    stateLabel: ongoing ? copy.ongoing : copy.finished,
    ...(minutes === 0 ? {} : {durationLabel: copy.duration(minutes)}),
    ...(activity.intensity === undefined
      ? {}
      : {intensityLabel: copy.intensities[activity.intensity]}),
    ...journalCardStatus(activity, locale),
    ongoing,
    tags: activity.tags,
    source: activity,
  };
};

export const selectActivityCards = (
  activities: readonly ActivitySnapshot[],
  locale: ActivitiesLocale,
  formatTime: (timestamp: number) => string,
  now: number,
): readonly ActivityCardViewModel[] =>
  activities.map(activity =>
    selectActivityCard(activity, locale, formatTime, now),
  );
