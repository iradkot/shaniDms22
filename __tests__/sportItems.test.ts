import {
  fetchSportItems,
  loadSportItemsByDate,
} from '../src/utils/sportItems.utils';

const mockLoad = jest.fn();
jest.mock('app/api/firebase/FirebaseService', () => ({
  getSportItems: () => mockLoad(),
}));
jest.mock('app/api/firebase/functions/getBgByDate', () => ({
  getBgDataByDate: async () => [],
}));

test('both activity consumers group by resolved start date, newest first', async () => {
  const morning = new Date(2026, 2, 30, 9).getTime();
  const hour = 3_600_000;
  const items = [
    {
      name: 'first',
      startTimestamp: morning,
      endTimestamp: morning + hour,
      durationMinutes: 60,
    },
    {
      name: 'previous-day',
      timestamp: morning - 24 * hour,
      endTimestamp: morning - 23 * hour,
      durationMinutes: 60,
    },
    {name: 'last', endTimestamp: morning + 3 * hour, durationMinutes: 60},
  ];
  mockLoad.mockResolvedValue(items);
  const grouped = await loadSportItemsByDate();
  expect(
    Object.values(grouped).map(group => group.map(item => item.name)),
  ).toEqual([['last', 'first'], ['previous-day']]);
  const set = jest.fn();
  await fetchSportItems(set);
  expect(set).toHaveBeenCalledWith(grouped);
});
