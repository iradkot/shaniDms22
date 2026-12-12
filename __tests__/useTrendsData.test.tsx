import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {fetchBgDataForDateRange} from 'app/api/apiRequests';
import {
  fetchTrendsRange,
  useTrendsData,
} from 'app/containers/MainTabsNavigator/Containers/Trends/hooks/useTrendsData';

jest.mock('app/api/apiRequests', () => ({fetchBgDataForDateRange: jest.fn()}));
jest.mock('app/utils/e2e', () => ({isE2E: false}));

const load = fetchBgDataForDateRange as jest.Mock;
const range = {
  start: new Date(2026, 2, 22),
  end: new Date(2026, 3, 5, 23, 59, 59, 999),
  rangeDays: 15,
};

it('retains only completed chunks on cancel and starts the next range cleanly', async () => {
  const date = range.start.getTime();
  const sample = {date, dateString: new Date(date).toISOString(), sgv: 100};
  let resolveNext!: (samples: unknown[]) => void;
  load.mockResolvedValueOnce([sample]).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        resolveNext = resolve;
      }),
  );
  let state!: ReturnType<typeof useTrendsData>;
  const Harness = (props: typeof range) => {
    state = useTrendsData(props);
    return null;
  };
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(<Harness {...range} />);
  });
  expect(state.daysFetched).toBe(7);
  expect(state.isLoading).toBe(true);
  act(() => state.cancelFetch());
  await act(async () => {
    resolveNext([{...sample, sgv: 150}]);
  });
  expect(state.bgData).toEqual([sample]);
  expect(state.daysFetched).toBe(7);
  expect(state.isLoading).toBe(false);
  expect(state.fetchCancelled).toBe(true);
  expect(load).toHaveBeenCalledTimes(2);

  load.mockResolvedValueOnce([]);
  await act(async () => {
    tree.update(
      <Harness {...range} start={new Date(2026, 3, 5)} rangeDays={1} />,
    );
  });
  expect(state.bgData).toEqual([]);
  expect(state.daysFetched).toBe(1);
  expect(state.fetchCancelled).toBe(false);
  expect(state.finalMetrics.dailyDetails).toHaveLength(0);
  act(() => tree.unmount());
});

it('discards superseded comparison requests before starting another chunk', async () => {
  load.mockReset().mockResolvedValueOnce([]);
  let current = true;
  const progress = jest.fn();
  const pending = fetchTrendsRange(range, () => current, progress);
  current = false;
  await expect(pending).resolves.toBeUndefined();
  expect(load).toHaveBeenCalledTimes(1);
  expect(progress).not.toHaveBeenCalled();
});
