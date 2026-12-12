/** Move local calendar dates without assuming that every day lasts 24 hours. */
export const startOfLocalDay = (timestampMs: number): number => {
  const date = new Date(timestampMs);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
};

export const moveLocalDays = (timestampMs: number, days: number): number => {
  const date = new Date(startOfLocalDay(timestampMs));
  date.setDate(date.getDate() + days);
  return date.getTime();
};
