import {createChatData} from '../../src/services/personalChat/data';
import {checkFacts} from '../../src/services/personalChat/checks';
import {formatFollowUpReply} from '../../src/services/personalChat/followUp';
import {followUpInvestigation} from '../../src/services/personalChat/followUpInvestigation';
import {runPersonalChat} from '../../src/services/personalChat/runPersonalChat';
import {planPersonalTips} from '../../src/services/personalChat/tipsPlan';

const at = (day: number, hour = 0, minute = 0) =>
  +new Date(2026, 0, day, hour, minute);
const now = at(21, 16);
const signal = new AbortController().signal;
const options = {
  eventHours: '00:00–06:00',
  reviewPeriod: {},
  allowProfileEstimates: false,
  focusLowReadings: true,
};
const request = {
  kind: 'compare' as const,
  startDate: '2026-01-15',
  endDate: '2026-01-21',
};
const range = <T>(records: T[]) => ({
  records,
  freshness: {kind: 'fresh' as const, fetchedAtMs: now},
  complete: true,
});
const question = 'למה יש לי היפואים בלילה לאחרונה?';
const records = [14, 19, 20].map(day => ({
  eventType: 'Meal Bolus',
  date: at(day, 23, 40),
  deliveredUnits: 1,
  notes: 'private',
}));

function fixture() {
  const glucose = jest.fn(async (start: number, end: number) => {
    if (end - start > 24 * 3600000) {
      throw new Error('private upstream error');
    }
    const rows = [];
    for (let date = start; date <= end; date += 300000) {
      const low = [15, 20, 21].some(d => date === at(d, 0, 25));
      rows.push({date, sgv: low ? 51 : 110});
    }
    return range(rows);
  });
  const data = createChatData({
    assertCurrentSource: () => {},
    thresholds: {
      veryLowMaxMgDl: 54,
      targetMinMgDl: 70,
      targetMaxMgDl: 140,
      highMaxMgDl: 180,
    },
    glucose,
    now: () => now,
    treatments: async (from, to) =>
      range(records.filter(row => row.date >= from && row.date <= to)),
    profile: async () => undefined,
  });
  return {data, glucose};
}

it('recovers individual nights, clips at 06:00 and keeps the previous evening out of overnight totals', async () => {
  const {data, glucose} = fixture();
  const result = await data(request, signal, options);
  expect(glucose).toHaveBeenCalledTimes(16);
  expect(glucose).toHaveBeenCalledWith(at(20, 23, 55), at(21, 6) - 1, signal);
  expect(result).toMatchObject({
    current: {startDate: request.startDate, endDate: request.endDate},
    windows: [{
      localHours: options.eventHours,
      current: {
        quality: 'adequate',
        coveragePercent: 100,
        daysWithAny: {below70: 3, below54: 3},
        minutes: {below70: 15, below54: 15},
        logged: {bolusStarts: 0},
        datesWithMostMinutesBelow70: ['2026-01-21', '2026-01-20'],
      },
      priorLogs: {assessed: 3, bolus: 3, carbs: 0},
      previous: {daysWithAny: {below70: 0}},
    }],
  });
  const events = await data(
    {...request, kind: 'events', startDate: request.endDate},
    signal,
    options,
  );
  expect(events).toMatchObject({
    days: [{
      glucoseMgDl: {coveragePercent: 100},
      insulin: {bolusUnits: 0},
      lowReadings: {
        quality: 'adequate',
        examples: [{
          lastBolusStart: {minutesBefore: 45},
          precedingRecordedInsulin: {quality: 'partial', bolusUnits: 1},
        }],
      },
    }],
  });
  expect(JSON.stringify([events, result])).not.toContain('private');
});

it('does not show a failed read as 0% CGM coverage even if logs succeed', async () => {
  const {data, glucose} = fixture();
  glucose.mockRejectedValue(new Error('private'));
  const result = await data(request, signal, options);
  expect(result).toHaveProperty('windows.0.current.quality', 'unavailable');
  expect(result).not.toHaveProperty('windows.0.current.coveragePercent');
  expect(result).not.toHaveProperty('windows.0.current.minutes');
  expect(checkFacts(request, result, true)).toContain('נכשלה');
  expect(checkFacts(request, result, true)).not.toContain('0%');
  const summary = await data({...request, kind: 'summary'}, signal);
  expect(summary).toHaveProperty('period.glucoseMgDl.quality', 'unavailable');
  expect(summary).not.toHaveProperty('period.glucoseMgDl.coveragePercent');
  glucose.mockResolvedValue(range([]));
  const empty = await data(request, signal, options);
  expect(empty).toHaveProperty('windows.0.current.quality', 'no-data');
  expect(checkFacts(request, empty, true)).toContain('לא חזרו מדידות');
});

it('keeps good nights through a single outage and never compares incomplete reads', async () => {
  const {data, glucose} = fixture();
  const read = glucose.getMockImplementation()!;
  glucose.mockImplementation(async (start, end) =>
    end === at(16, 6) - 1
      ? {...range([{date: at(16, 1), sgv: 45}]), complete: false}
      : read(start, end),
  );
  const result = await data(request, signal, options);
  expect(result).toMatchObject({
    windows: [{current: {
      daysObserved: 6,
      failedGlucoseDays: 1,
      daysWithAny: {below70: 3},
    }}],
  });
  expect(result).not.toHaveProperty('windows.0.changePercentagePoints');
});

it('respects the cutoff, an explicit opt-out and acute questions', async () => {
  const plan = (text: string, time: number) =>
    planPersonalTips(text, [], new Date(time), []);
  expect(plan(question, at(21, 5, 59))?.endDate).toBe('2026-01-20');
  expect(plan(question, at(21, 6))?.endDate).toBe('2026-01-21');
  expect(plan(question + ' בלי פרופיל', now)?.includeProfile).toBe(false);
  expect(plan(question + ' אני בהיפו עכשיו', now)).toBeUndefined();
  expect(plan('Why do I keep going low at night?', now)?.hours).toBe(options.eventHours);
  const {data, glucose} = fixture();
  await expect(data(request, signal)).rejects.toThrow(RangeError);
  const abort = new AbortController();
  glucose.mockImplementationOnce(async () => {
    abort.abort();
    throw new Error('private');
  });
  await expect(data(request, abort.signal, options)).rejects.toMatchObject({name: 'AbortError'});
  expect(glucose).toHaveBeenCalledTimes(1);
});

it('runs a focused review with missing settings and a generic writer, then accepts a same-day follow-up', async () => {
  jest.useFakeTimers({now, doNotFake: ['setTimeout']});
  try {
    const {data} = fixture();
    const chat = jest.fn()
      .mockResolvedValueOnce(JSON.stringify({reads: [{kind: 'review', days: 7}]}))
      .mockResolvedValue('Missing context.');
    const read = jest.fn().mockRejectedValue(new Error('private'));
    const result = await runPersonalChat({
      tools: {data, insights: {description: 'profile', read}},
      messages: [{role: 'user', content: question}],
      locale: 'he',
      endpoints: [],
      webEnabled: false,
      patientContext: '',
      signal,
      chat,
      confirmProfile: async () => true,
      confirmSearch: async () => false,
    });
    expect(result.answer).toContain('3 מתוך 7 לילות');
    expect(result.answer).toContain('45 דקות');
    expect(result.answer).toContain('לארוחה או לתיקון');
    expect(result.checks.join(' ')).toContain('00:00–06:00');
    expect(result.checks.join(' ')).not.toContain('private');
    const card = result.followUp!;
    expect(card.endDate).toBe(request.endDate);
    const reply = formatFollowUpReply(card, 'he', {activity: 'כן'}, 'מידע נוסף');
    const follow = followUpInvestigation(
      {role: 'assistant', content: result.answer, followUp: card},
      'he',
      reply,
      new Date(now),
    );
    expect(follow?.reads).toEqual([request]);
  } finally {
    jest.useRealTimers();
  }
});
