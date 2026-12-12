import {
  buildDateRangeChunks,
  buildPreviousComparisonRange,
} from '../src/containers/MainTabsNavigator/Containers/Trends/utils/comparisonRanges';

describe('comparison range helpers', () => {
  it('builds a previous comparison range with full start and end days', () => {
    const range = buildPreviousComparisonRange({
      currentStart: new Date(2026, 6, 3),
      rangeDays: 7,
      offsetDays: 7,
    });

    expect(localDateParts(range.start)).toEqual([2026, 5, 26, 0, 0, 0, 0]);
    expect(localDateParts(range.end)).toEqual([2026, 6, 2, 23, 59, 59, 999]);
  });

  it.each([new Date(2026, 2, 22), new Date(2026, 9, 20)])(
    'keeps local calendar days contiguous across DST and clips the final time from %s',
    start => {
      const end = new Date(start);
      end.setDate(start.getDate() + 9);
      end.setHours(13, 14, 15, 16);
      const [first, last] = buildDateRangeChunks({start, end}, 7);
      expect(first.start).toEqual(start);
      expect(first.end.getTime() + 1).toBe(last.start.getTime());
      expect(last.start.getHours()).toBe(0);
      expect(last.end).toEqual(end);
    },
  );

  it('keeps chunk end dates at end of day', () => {
    const chunks = buildDateRangeChunks(
      {
        start: new Date(2026, 5, 26, 0, 0, 0, 0),
        end: new Date(2026, 6, 2, 23, 59, 59, 999),
      },
      7,
    );

    expect(chunks).toHaveLength(1);
    expect(localDateParts(chunks[0].start)).toEqual([2026, 5, 26, 0, 0, 0, 0]);
    expect(localDateParts(chunks[0].end)).toEqual([
      2026,
      6,
      2,
      23,
      59,
      59,
      999,
    ]);
  });

  it('splits longer ranges without dropping the last day of each chunk', () => {
    const chunks = buildDateRangeChunks(
      {
        start: new Date(2026, 5, 1, 0, 0, 0, 0),
        end: new Date(2026, 5, 10, 23, 59, 59, 999),
      },
      7,
    );

    expect(chunks).toHaveLength(2);
    expect(localDateParts(chunks[0].start)).toEqual([2026, 5, 1, 0, 0, 0, 0]);
    expect(localDateParts(chunks[0].end)).toEqual([
      2026,
      5,
      7,
      23,
      59,
      59,
      999,
    ]);
    expect(localDateParts(chunks[1].start)).toEqual([2026, 5, 8, 0, 0, 0, 0]);
    expect(localDateParts(chunks[1].end)).toEqual([
      2026,
      5,
      10,
      23,
      59,
      59,
      999,
    ]);
  });
});

function localDateParts(date: Date) {
  return [
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
    date.getHours(),
    date.getMinutes(),
    date.getSeconds(),
    date.getMilliseconds(),
  ];
}
