import {assertRecommendationOutputSafe} from '../../src/services/aiRecommendations/recommendationOutputSafety';
import {
  createRecommendationMemoryStore,
  type RecommendationMemory,
} from '../../src/services/aiRecommendations/recommendationMemory';
import {runPersonalChat} from '../../src/services/personalChat/runPersonalChat';
import {
  asksSettingsChange,
  personalSettingsRules,
  settingsDays,
} from '../../src/services/personalChat/settingsAdvice';
import {createChatSettings} from '../../src/services/personalChat/settingsSuggestion';
import type {SettingsSuggestion} from '../../src/modules/settingsSuggestions';

const suggestion: SettingsSuggestion = {
  startDate: '2026-10-01',
  endDate: '2026-10-14',
  daysUsed: 14,
  daysRequested: 14,
  basal: [
    {from: '00:00', until: '06:00', current: 0.8, suggested: 0.9},
    {from: '06:00', until: '24:00', current: 1, suggested: 1},
  ],
  dailyBasal: {current: 22.8, suggested: 23.4},
  isfUnit: 'mg/dL/U',
  isf: [{from: '00:00', until: '24:00', current: 50, suggested: 46}],
  isfSamples: 120,
  carbRatio: [{from: '00:00', until: '24:00', current: 10, suggested: 10}],
  meals: 9,
  limits: [],
};

function fixture(question: string, settingsAdvice?: boolean) {
  const chat = jest.fn().mockResolvedValue('{"reads":[]}');
  const settings = jest.fn().mockResolvedValue({suggestion});
  const input: Parameters<typeof runPersonalChat>[0] = {
    tools: {settings},
    chat,
    confirmSearch: jest.fn(),
    signal: new AbortController().signal,
    locale: 'he',
    webEnabled: false,
    endpoints: [],
    patientContext: '',
    messages: [{role: 'user', content: question}],
    ...(settingsAdvice === undefined ? {} : {settingsAdvice}),
  };
  return {input, chat, settings};
}

describe('asksSettingsChange', () => {
  it.each([
    'תמליץ לי על שינוי בהגדרות הלופ',
    'ביקשתי המלצה לשינוי בתכנית בלופ',
    'מה כדאי לשנות בבזאל?',
    'תריץ autotune',
    'Recommend changes to my Loop settings',
    'How should I adjust my basal?',
    'Suggest a new carb ratio',
  ])('matches %s', question => {
    expect(asksSettingsChange(question)).toBe(true);
  });
  it.each([
    'אילו שינויים בהגדרות Loop נרשמו בין 2026-10-01 ל־2026-10-14?',
    'Which Loop settings changes were recorded last week?',
    'כמה אינסולין קיבלתי אתמול?',
    'What is basal insulin?',
    'תמליץ לי על ארוחת בוקר',
  ])('ignores %s', question => {
    expect(asksSettingsChange(question)).toBe(false);
  });
  it('reads the requested period', () => {
    expect(settingsDays('המלצה להגדרות לפי 21 ימים')).toBe(21);
    expect(settingsDays('tune my basal from 3 weeks')).toBe(21);
    expect(settingsDays('tune my basal')).toBe(14);
    expect(settingsDays('tune my basal from 90 days')).toBe(30);
  });
});

describe('settings suggestions in chat', () => {
  it('offers the opt-in and computes nothing while it is off', async () => {
    const {input, chat, settings} = fixture('תמליץ על שינוי בהגדרות הלופ');
    const reply = await runPersonalChat(input);
    expect(reply.settingsOffer).toBe(true);
    expect(reply.settingsSuggestion).toBeUndefined();
    expect(settings).not.toHaveBeenCalled();
    expect(chat).not.toHaveBeenCalled();
  });

  it('answers with locally computed numbers and no model once accepted', async () => {
    const {input, chat, settings} = fixture(
      'תמליץ על שינוי בהגדרות הלופ לפי 10 ימים',
      true,
    );
    const reply = await runPersonalChat(input);
    expect(settings).toHaveBeenCalledWith(10, input.signal);
    expect(chat).not.toHaveBeenCalled();
    expect(reply.settingsSuggestion).toEqual(suggestion);
    expect(reply.answer).toContain('מ־0.8 ל־0.9');
    expect(reply.answer).toContain('מ־50 ל־46');
    expect(reply.settingsOffer).toBeUndefined();
  });

  it('says plainly why nothing could be computed', async () => {
    const {input, settings} = fixture('תמליץ על שינוי בהגדרות הלופ', true);
    settings.mockResolvedValue({unavailable: 'recentChange'});
    const reply = await runPersonalChat(input);
    expect(reply.answer).toContain('מוקדם מדי');
    expect(reply.settingsSuggestion).toBeUndefined();
    settings.mockRejectedValue(new Error('network'));
    expect((await runPersonalChat(input)).answer).toContain('אי אפשר לחשב');
  });

  it('lifts the ban on settings talk for the writer only after opt-in', async () => {
    const writerRules = async (settingsAdvice: boolean) => {
      const {input, chat} = fixture('למה הלילות שלי גבוהים?', settingsAdvice);
      chat
        .mockResolvedValueOnce('{"reads":[],"webQuery":null}')
        .mockResolvedValue('Lowering the overnight basal is not supported by this.');
      const run = runPersonalChat({...input, locale: 'en'});
      if (!settingsAdvice) {
        await expect(run).rejects.toThrow('unsupported treatment');
      } else {
        await run;
      }
      return String(chat.mock.calls[1][0][0].content);
    };
    const strict = await writerRules(false);
    const personal = await writerRules(true);
    expect(strict).toContain('Never propose changing an insulin setting');
    expect(strict).toContain('direction of setting changes');
    expect(personal).not.toContain('Never propose changing an insulin setting');
    expect(personal).not.toContain('direction of setting changes');
    expect(personal).toContain('Lead with the bottom line');
    expect(personal).toContain('Never invent, extrapolate or recompute');
  });

  it('keeps the personal rules in step with the standard ones', () => {
    expect(() => personalSettingsRules()).not.toThrow();
  });
});

describe('output backstop', () => {
  it('allows settings direction only with the option and never a dose', () => {
    const setting = 'Consider lowering the overnight basal rate.';
    expect(() => assertRecommendationOutputSafe(setting)).toThrow();
    expect(() =>
      assertRecommendationOutputSafe(setting, {allowSettings: true}),
    ).not.toThrow();
    expect(() =>
      assertRecommendationOutputSafe('Take 3 units now.', {allowSettings: true}),
    ).toThrow();
    expect(() =>
      assertRecommendationOutputSafe('תזריק עכשיו 2 יחידות', {
        allowSettings: true,
      }),
    ).toThrow();
  });
});

describe('stored opt-in and card', () => {
  it('keeps a valid acceptance and card, and drops anything else', async () => {
    const rows = new Map<string, string>();
    const storage = {
      getItem: async (key: string) => rows.get(key) ?? null,
      setItem: async (key: string, value: string) => {
        rows.set(key, value);
      },
    };
    const store = createRecommendationMemoryStore({storage, scopeId: 'scope'});
    const save = (settingsAdvice: unknown) =>
      store.update(
        current =>
          ({
            ...current,
            settingsAdvice,
            conversations: [
              {
                id: 'c1',
                title: 't',
                specialist: 'general-chat',
                createdAt: 1,
                updatedAt: 2,
                recommendation: {kind: 'chat'},
                messages: [
                  {role: 'user', content: 'q'},
                  {role: 'assistant', content: 'a', settingsSuggestion: suggestion},
                  {
                    role: 'assistant',
                    content: 'b',
                    settingsOffer: true,
                    settingsSuggestion: {...suggestion, isfUnit: 'x'},
                  },
                ],
              },
            ],
          } as unknown as RecommendationMemory),
      );
    await save({acceptedAt: 1_700_000_000_000});
    const kept = await store.read();
    expect(kept.settingsAdvice).toEqual({acceptedAt: 1_700_000_000_000});
    const messages = kept.conversations[0]!.messages;
    expect(messages[1]!.settingsSuggestion).toEqual(suggestion);
    expect(messages[2]!.settingsSuggestion).toBeUndefined();
    expect(messages[2]!.settingsOffer).toBe(true);
    await save(true);
    expect((await store.read()).settingsAdvice).toBeUndefined();
  });
});

describe('createChatSettings', () => {
  const HOUR = 3_600_000;
  const now = new Date(2026, 9, 20, 12).getTime();
  const fresh = {kind: 'fresh' as const, fetchedAtMs: now};
  const profile = (effectiveFromMs: number, basal: number) => ({
    effectiveFromMs,
    timeZone: null,
    units: {
      carbRatio: 'g/U',
      isf: 'mg/dL/U',
      basal: 'U/h',
      targetLow: 'mg/dL',
      targetHigh: 'mg/dL',
    },
    schedules: {
      basal: [{from: '00:00', value: basal}],
      isf: [{from: '00:00', value: 50}],
      carbRatio: [{from: '00:00', value: 10}],
    },
    diaHours: 6,
    overrideRecorded: false,
  });
  const ports = (profiles: ReturnType<typeof profile>[]) => ({
    assertCurrentSource: () => undefined,
    now: () => now,
    glucose: jest.fn(async (start: number, end: number) => {
      const records = [];
      for (let date = Math.ceil(start / 300_000) * 300_000; date <= end; date += 300_000) {
        records.push({date, sgv: 110});
      }
      return {records, complete: true, freshness: fresh};
    }),
    treatments: jest.fn(async () => ({
      records: [],
      complete: true,
      freshness: fresh,
    })),
    readProfiles: jest.fn(async () => profiles),
  });
  const signal = new AbortController().signal;

  it('computes from completed 04:00 days on the current settings', async () => {
    const source = ports([profile(now - 60 * 24 * HOUR, 1)]);
    const outcome = await createChatSettings(source)(7, signal);
    if (!('suggestion' in outcome)) {
      throw new Error('expected a suggestion');
    }
    expect(outcome.suggestion.daysUsed).toBe(7);
    expect(outcome.suggestion.endDate).toBe('2026-10-19');
    expect(outcome.suggestion.basal).toEqual([
      {from: '00:00', until: '24:00', current: 1, suggested: 1},
    ]);
    expect(outcome.suggestion.limits).toContain('noCarbs');
  });

  it('uses only days since the last settings change', async () => {
    const changedAt = new Date(2026, 9, 16, 9).getTime();
    const recent = await createChatSettings(
      ports([profile(now - 60 * 24 * HOUR, 0.9), profile(changedAt, 1)]),
    )(14, signal);
    expect('suggestion' in recent && recent.suggestion.daysUsed).toBe(3);
    const tooNew = await createChatSettings(
      ports([profile(now - 60 * 24 * HOUR, 0.9), profile(now - 30 * HOUR, 1)]),
    )(14, signal);
    expect(tooNew).toEqual({unavailable: 'recentChange'});
  });

  it('refuses to guess from a missing profile or incomplete history', async () => {
    expect(await createChatSettings(ports([]))(14, signal)).toEqual({
      unavailable: 'profile',
    });
    const partial = ports([profile(now - 60 * 24 * HOUR, 1)]);
    partial.treatments.mockResolvedValue({
      records: [],
      complete: false,
      freshness: fresh,
    });
    expect(await createChatSettings(partial)(14, signal)).toEqual({
      unavailable: 'history',
    });
  });
});
