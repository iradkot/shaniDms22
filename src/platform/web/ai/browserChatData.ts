import type {TrendsRangeThresholds} from '../../../modules/trends';
import {buildEstimatedBasalProfileHistoryFromSchedules} from '../../../services/insulin/estimatedBasalProfile';
import {createChatData} from '../../../services/personalChat/data';
import type {BrowserNightscoutClient} from '../nightscout';

export const createBrowserChatData = (input: {
  readonly client: Pick<
    BrowserNightscoutClient,
    'readEntries' | 'readRecordedTreatments'
  > &
    Partial<Pick<BrowserNightscoutClient, 'readBasalProfileHistory'>>;
  readonly thresholds: TrendsRangeThresholds;
  readonly assertCurrentSource: () => void;
  readonly now?: () => number;
}) =>
  createChatData({
    thresholds: input.thresholds,
    assertCurrentSource: input.assertCurrentSource,
    ...(input.now ? {now: input.now} : {}),
    glucose: (start, end, signal) =>
      input.client.readEntries(start, end, signal),
    treatments: (start, end, signal) =>
      input.client.readRecordedTreatments(start, end, signal),
    profile: async (start, end, signal) => {
      const range = await input.client.readBasalProfileHistory?.(
        start,
        end,
        signal,
      );
      return range?.complete && range.freshness.kind === 'fresh'
        ? buildEstimatedBasalProfileHistoryFromSchedules(
            range.records,
            start,
            end,
          )
        : undefined;
    },
  });
