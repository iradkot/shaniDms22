import FirebaseService from 'app/api/firebase/FirebaseService';
import {
  formatDateToDateAndTimeString,
  getRelativeDateText,
} from 'app/utils/datetime.utils';
import {
  formattedSportItemDTO,
  SportItemDTO,
  SportItemsByRelativeDate,
} from 'app/types/sport.types';
import {getBgDataByDate} from 'app/api/firebase/functions/getBgByDate';

export const formatSportItem = async (
  item: SportItemDTO,
): Promise<formattedSportItemDTO> => {
  const legacyTimestamp = (item as SportItemDTO & {timestamp?: number})
    .timestamp;
  const startTimestamp = Number.isFinite(item.startTimestamp)
    ? item.startTimestamp
    : Number.isFinite(legacyTimestamp)
    ? (legacyTimestamp as number)
    : item.endTimestamp - Math.max(0, item.durationMinutes) * 60_000;
  const startDate = new Date(startTimestamp);
  startDate.setHours(startDate.getHours() - 1);
  const endDate = new Date(item.endTimestamp);
  endDate.setHours(endDate.getHours() + 3);
  const bgData = await getBgDataByDate({
    startDate,
    endDate,
  });
  const durationMinutes =
    item.durationMinutes > 0
      ? item.durationMinutes
      : Math.max(0, Math.round((item.endTimestamp - startTimestamp) / 60_000));

  return {
    ...item,
    startTimestamp,
    durationMinutes,
    bgData,
    localDateString: formatDateToDateAndTimeString(startTimestamp),
  };
};

export const loadSportItemsByDate =
  async (): Promise<SportItemsByRelativeDate> => {
    const items = await FirebaseService.getSportItems();
    const formatted = await Promise.all(items.map(formatSportItem));
    formatted.sort((a, b) => b.startTimestamp - a.startTimestamp);
    return formatted.reduce<SportItemsByRelativeDate>((grouped, item) => {
      const label = getRelativeDateText(new Date(item.startTimestamp));
      (grouped[label] ??= []).push(item);
      return grouped;
    }, {});
  };

export const fetchSportItems = async (
  setSportItems: (items: SportItemsByRelativeDate) => void,
): Promise<void> => {
  setSportItems(await loadSportItemsByDate());
};
