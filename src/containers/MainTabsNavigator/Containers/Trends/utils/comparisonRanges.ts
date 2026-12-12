import {differenceInCalendarDays, startOfDay, endOfDay} from 'date-fns';

export interface DateRange {
  start: Date;
  end: Date;
}

export {startOfDay, endOfDay};

export const buildPreviousComparisonRange = ({
  currentStart,
  rangeDays,
  offsetDays,
}: {
  currentStart: Date;
  rangeDays: number;
  offsetDays: number;
}): DateRange => {
  const start = startOfDay(currentStart);
  start.setDate(start.getDate() - offsetDays);

  const end = endOfDay(start);
  end.setDate(start.getDate() + (rangeDays - 1));

  return {start, end};
};

export const buildDateRangeChunks = (
  range: DateRange,
  chunkSize: number,
): DateRange[] => {
  if (
    !Number.isSafeInteger(chunkSize) ||
    chunkSize <= 0 ||
    range.end < range.start
  ) {
    return [];
  }
  const totalDays = differenceInCalendarDays(range.end, range.start) + 1;
  const totalChunks = Math.ceil(totalDays / chunkSize);

  return Array.from({length: totalChunks}, (_, i) => {
    const chunkStart = startOfDay(range.start);
    chunkStart.setDate(chunkStart.getDate() + i * chunkSize);

    const chunkEnd = endOfDay(chunkStart);
    chunkEnd.setDate(chunkStart.getDate() + chunkSize - 1);
    if (chunkEnd.getTime() > range.end.getTime()) {
      chunkEnd.setTime(range.end.getTime());
    }

    return {start: chunkStart, end: chunkEnd};
  });
};
