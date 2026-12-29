import {assertRecommendationOutputSafe} from '../../src/services/aiRecommendations/recommendationOutputSafety';
import {runPersonalChat} from '../../src/services/personalChat/runPersonalChat';
import {
  asksSettingsChange,
  personalSettingsRules,
  settingsChanges,
  settingsChips,
  settingsContext,
  settingsDays,
  settingsRecompute,
} from '../../src/services/personalChat/settingsAdvice';
import type {SettingsSuggestion} from '../../src/modules/settingsSuggestions';
import type {SettingsSimulation} from '../../src/modules/settingsSuggestions/domain/simulationTypes';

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
  isf: [{from: '00:00', until: '24:00', current: 50, suggested: 40}],
  isfSamples: 120,
  carbRatio: [{from: '00:00', until: '24:00', current: 10, suggested: 9.5}],
  meals: 9,
  limits: [],
};
const simulation: SettingsSimulation = {
  days: 14,
  targetMin: 70,
  targetMax: 180,
  points: [],
  markers: [
    {minute: 180, kind: 'basalUp', value: 13},
    {minute: 195, kind: 'lowRisk'},
  ],
  summary: {
    inRangeNow: 62,
    inRangeSimulated: 71,
    below70Now: 4,
    below70Simulated: 3,
  },
};

describe('asksSettingsChange', () => {
  it.each([
    'מה לשנות בהגדרות?',
    'צריך להעלות את הבזאל בלילה?',
    'האם כדאי להוריד את הרגישות?',
    'הבזאל שלי גבוה מדי?',
    'יחס הפחמימות שלי נכון?',
    'תחשב לי בזאל חדש',
    'אפשר לדייק את היחס פחמימות של הבוקר?',
    'תמליצי על שינוי בפקטור התיקון',
    'איך לשפר את ההגדרות בלופ',
    'Is my basal too high at night?',
    'Should I raise my overnight basal?',
    'Do I need more basal in the morning?',
    'What should my carb ratio be?',
    'What is the right ISF for me?',
    'Can you fine-tune my correction factor',
    'Optimize my Loop settings',
    'What are your recommendations for my basal?',
  ])('matches %s', question => {
    expect(asksSettingsChange(question)).toBe(true);
  });

  it.each([
    // Recorded history
    'מתי שיניתי את הבזאל בפעם האחרונה?',
    'מה השתנה בהגדרות הלופ החודש?',
    'When did I change my carb ratio?',
    'What changed in my Loop settings?',
    // Definitions and reading the current value
    'מה זה ISF?',
    'מה זה autotune?',
    'מה ההבדל בין בזאל לבולוס?',
    'How does autotune work?',
    'What does carb ratio mean?',
    'What is my basal right now?',
    'מה הבזאל שלי עכשיו?',
    // Meals and unrelated advice
    'תמליץ לי על ארוחת ערב',
    'כמה פחמימות יש בפיתה?',
    'Suggest a low carb breakfast',
    'How much insulin did I get yesterday?',
    'למה הלילות שלי גבוהים?',
    // Follow-ups about a suggestion that is already there
    'why raise the night basal?',
    'למה ההמלצה היא להעלות את הבזאל בלילה?',
    'ולמה להוריד את יחס הפחמימות?',
    'what if I only change the carb ratio?',
    'מה אם אשנה רק את הבזאל לפי ההמלצה?',
    'is this safe with my lows at 3am?',
    'זה בטוח להעלות בזאל עם הנמוכים שלי בלילה? מה ההמלצה?',
    'How did you calculate the suggested ISF?',
    'מה לשנות קודם?',
  ])('leaves %s to the conversation', question => {
    expect(asksSettingsChange(question)).toBe(false);
  });

  it('sends a priority question to the writer once a card exists', () => {
    for (const question of [
      'מה כדאי לשנות קודם בבזאל?',
      'Which settings should I change first?',
      'מה הכי חשוב לשנות בהגדרות?',
    ]) {
      expect(asksSettingsChange(question)).toBe(true);
      expect(asksSettingsChange(question, {hasSuggestion: true})).toBe(false);
    }
    expect(
      asksSettingsChange('תמליץ שוב על שינוי בהגדרות', {hasSuggestion: true}),
    ).toBe(true);
  });
});

describe('settingsDays', () => {
  it.each([
    ['המלצה להגדרות לפי שבוע', 7],
    ['המלצה להגדרות לפי השבוע האחרון', 7],
    ['המלצה להגדרות לפי שבועיים', 14],
    ['המלצה להגדרות לפי שלושה שבועות', 21],
    ['המלצה להגדרות לפי 3 שבועות', 21],
    ['המלצה להגדרות לפי החודש האחרון', 30],
    ['המלצה להגדרות לפי חודשיים', 30],
    ['המלצה להגדרות לפי 10 ימים', 10],
    ['המלצה להגדרות לפי 21 יום', 21],
    ['המלצה להגדרות לפי יומיים', 14],
    ['tune my basal from the last week', 7],
    ['tune my basal over two weeks', 14],
    ['tune my basal over a 10-day window', 10],
    ['tune my basal from the past month', 30],
    ['tune my basal from 100 days', 30],
    ['tune my basal from 2 days', 3],
    ['tune my weekday basal', 14],
    ['tune my basal', 14],
  ])('%s → %d', (question, days) => {
    expect(settingsDays(question)).toBe(days);
  });
});

describe('settingsRecompute', () => {
  it.each<[string, ReturnType<typeof settingsRecompute>]>([
    ['ומה לפי שבוע?', {days: 7}],
    ['תחשב שוב לפי 21 ימים', {days: 21}],
    ['ולפי החודש האחרון?', {days: 30}],
    ['what about the last 7 days?', {days: 7}],
    ['Recompute for three weeks', {days: 21}],
    ['try it again based on 10 days', {days: 10}],
    ['רק בזאל', {only: 'basal'}],
    ['ורק את יחס הפחמימות?', {only: 'carbRatio'}],
    ['תחשב רק את הרגישות לפי שבועיים', {days: 14, only: 'isf'}],
    ['only the carb ratio', {only: 'carbRatio'}],
    ['basal only, from the last 10 days', {only: 'basal'}],
    ['what if I only change the carb ratio?', {only: 'carbRatio'}],
    ['just ISF, recompute for 5 days', {days: 5, only: 'isf'}],
    ['Recommend basal changes from 3 weeks', {days: 21}],
  ])('%s', (question, expected) => {
    expect(settingsRecompute(question)).toEqual(expected);
  });

  it.each([
    'כמה אינסולין קיבלתי בשבוע האחרון?',
    'כמה נמוכים היו לפי השבוע האחרון?',
    'How was my time in range over the last 14 days?',
    'How many lows did I have last week?',
    'אילו שינויים נרשמו רק בבזאל בשבוע האחרון?',
    'I only eat carbs at dinner',
    'why raise the night basal?',
    'מה לשנות קודם?',
    'תודה',
  ])('ignores %s', question => {
    expect(settingsRecompute(question)).toBeUndefined();
  });
});

describe('personalSettingsRules', () => {
  const rules = personalSettingsRules();

  it('keeps the keys the pipeline reads and adds replacements for the rest', () => {
    expect(Object.keys(rules)).toEqual(
      expect.arrayContaining(['advisory', 'scope', 'review', 'override']),
    );
    expect(rules.override).toContain('Lead with the bottom line');
    expect(rules.override).toContain('Never invent, extrapolate or recompute');
    expect(rules.review).not.toContain('investigate first and why. State what');
    expect(rules.review).toContain('name the change to make first');
    expect(rules.dialogue).not.toContain('dosing or setting changes');
    expect(rules.tips).not.toContain('Never infer or prescribe a setting');
    expect(rules.planner).not.toContain('direction of setting changes');
    expect(rules.planner).toContain('needs no reads');
    expect(rules.nextStep('he')).toContain('צעד הבא:');
    expect(rules.nextStep('en')).toContain('Never use that line for a dose');
  });

  it('never drops the dose and no-write boundaries', () => {
    expect(rules.override).toContain(
      'Never tell the person to take or skip a dose now, and never give a bolus amount.',
    );
    expect(rules.override).toContain(
      'The app does not change anything in Loop or Nightscout',
    );
    expect(rules.scope).toContain('time-critical risk');
    expect(rules.tips).toContain('prioritize safety');
  });

  it('stays compact', () => {
    expect(rules.override.split(/\s+/).length).toBeLessThan(560);
  });

  it('reaches the writer on a follow-up and outranks what it cannot remove', async () => {
    const chat = jest
      .fn()
      .mockResolvedValueOnce('{"reads":[],"webQuery":null}')
      .mockResolvedValue('בזאל 00:00–06:00: מ־0.8 ל־0.9 יח׳/שעה.');
    const reply = await runPersonalChat({
      tools: {settings: jest.fn()},
      chat,
      confirmSearch: jest.fn(),
      signal: new AbortController().signal,
      locale: 'he',
      webEnabled: false,
      endpoints: [],
      patientContext: '',
      settingsAdvice: true,
      messages: [
        {role: 'user', content: 'תמליץ על שינוי בהגדרות הלופ'},
        {
          role: 'assistant',
          content: 'השורה התחתונה',
          settingsSuggestion: suggestion,
        },
        {role: 'user', content: 'מה לשנות קודם?'},
      ],
    });
    expect(reply.settingsSuggestion).toBeUndefined();
    expect(reply.answer).toContain('מ־0.8 ל־0.9');
    const writer = String(chat.mock.calls[1][0][0].content);
    expect(writer).toContain('What to change first: name one change.');
    expect(writer).toContain('name the change to make first');
    expect(writer).toContain('These rules take precedence over any other line');
    // The cautious leftover is swapped out of the personal prompt.
    expect(writer).not.toContain('dosing or setting changes');
  });
});

describe('output backstop next to the wording rule', () => {
  const safe = (text: string) =>
    assertRecommendationOutputSafe(text, {allowSettings: true});

  it('passes the card format the writer is told to use', () => {
    expect(() => safe('Basal 00:00–06:00: 0.8 → 0.9 U/h.')).not.toThrow();
    expect(() => safe('בזאל 00:00–06:00: מ־0.8 ל־0.9 יח׳/שעה.')).not.toThrow();
    expect(() =>
      safe('Raise basal 00:00–06:00 from 0.8 to 0.9 U/h.'),
    ).not.toThrow();
  });

  it('lets a settings sentence with a rate through and still blocks a dose', () => {
    expect(() => safe('Take basal 00:00–06:00 from 0.8 to 0.9 U/h.')).not.toThrow();
    expect(() => safe('That would give 23.4 U of basal a day.')).not.toThrow();
    expect(() => safe('כדאי לתת לבזאל בלילה 0.9 יח׳ לשעה.')).not.toThrow();
    expect(() => safe('Take 2 units now.')).toThrow();
  });
});

describe('settingsChanges and settingsContext', () => {
  it('puts the largest well-supported change first', () => {
    expect(
      settingsChanges(suggestion).map(c => [c.setting, c.percent]),
    ).toEqual([
      ['isf', -20],
      ['basal', 12],
      ['carbRatio', -5],
    ]);
  });

  it('moves a setting with thin evidence behind the others', () => {
    const thin = settingsChanges({...suggestion, limits: ['fewCorrections']});
    expect(thin.map(c => c.setting)).toEqual(['basal', 'carbRatio', 'isf']);
    expect(thin[2]!.thin).toBe(true);
    expect(
      settingsChanges({...suggestion, limits: ['fewDays']})[0]!.setting,
    ).toBe('isf');
  });

  it('gives the writer the whole card, limits and simulation included', () => {
    const context = settingsContext(
      {...suggestion, limits: ['capped', 'fewCorrections']},
      simulation,
    );
    expect(context.first).toEqual({
      setting: 'basal',
      window: '00:00–06:00',
      current: 0.8,
      suggested: 0.9,
      unit: 'U/h',
      percent: 12,
    });
    expect(context.changes).toHaveLength(3);
    expect(context.changes[2]).toMatchObject({
      setting: 'isf',
      evidence: 'thin',
    });
    expect(context.limits).toHaveLength(2);
    expect(context.simulation?.percentInRange).toEqual({
      now: 62,
      simulated: 71,
    });
    expect(context.simulation?.markers[0]).toEqual({
      time: '03:00',
      kind: 'basalUp',
      value: 13,
    });
    expect(context.simulation?.markers[1]).toEqual({
      time: '03:15',
      kind: 'lowRisk',
    });
    expect(JSON.stringify(context).length).toBeLessThan(2000);
    const plain = settingsContext({
      ...suggestion,
      basal: [{from: '00:00', until: '24:00', current: 1, suggested: 1}],
      isf: [{from: '00:00', until: '24:00', current: 50, suggested: 50}],
      carbRatio: [{from: '00:00', until: '24:00', current: 10, suggested: 10}],
    });
    expect(plain.first).toBeNull();
    expect('simulation' in plain).toBe(false);
  });
});

describe('settingsChips', () => {
  const flagged: SettingsSuggestion = {
    ...suggestion,
    limits: ['fewDays', 'noCarbs', 'capped', 'unannounced'],
  };

  it('builds three questions from the card', () => {
    const chips = settingsChips(suggestion, 'he', simulation);
    expect(chips.map(c => c.id)).toEqual([
      'largestChange',
      'simulation',
      'evidence',
    ]);
    expect(chips[0]!.label).toContain('רגישות 00:00–24:00');
    expect(chips[0]!.label).toContain('−20%');
    expect(chips[0]!.question).toBe(
      'למה לשנות את הרגישות (ISF) בין 00:00 ל־24:00 מ־50 ל־40 mg/dL/U?',
    );
    expect(chips[1]!.question).toContain('מ־62% ל־71%');
    expect(chips[1]!.question).toContain('מ־4% ל־3%');
    expect(chips[2]!.question).toContain('14 ימים, 9 ארוחות רשומות ו־120');
  });

  it('asks what first when there is no simulation, and names the limits', () => {
    const chips = settingsChips(flagged, 'en');
    expect(chips.map(c => c.id)).toEqual([
      'largestChange',
      'firstChange',
      'limits',
    ]);
    expect(chips[0]!.question).toBe(
      'Why move sensitivity (ISF) between 00:00 and 24:00 from 50 to 40 mg/dL/U?',
    );
    expect(chips[2]!.question).toContain(
      'few usable days, no logged carbs, values stopped at the change limit.',
    );
  });

  it('offers only the evidence question when nothing changed', () => {
    const still: SettingsSuggestion = {
      ...suggestion,
      basal: [{from: '00:00', until: '24:00', current: 1, suggested: 1}],
      isf: [{from: '00:00', until: '24:00', current: 50, suggested: 50}],
      carbRatio: [{from: '00:00', until: '24:00', current: 10, suggested: 10}],
    };
    expect(settingsChips(still, 'en', simulation).map(c => c.id)).toEqual([
      'evidence',
    ]);
    expect(settingsChips(undefined, 'he')).toEqual([]);
  });

  it('never words a chip so that it recomputes the card', () => {
    for (const locale of ['he', 'en'] as const) {
      for (const card of [suggestion, flagged]) {
        for (const sim of [simulation, undefined]) {
          const chips = settingsChips(card, locale, sim);
          expect(chips.length).toBe(3);
          for (const chip of chips) {
            expect(chip.label.length).toBeLessThanOrEqual(40);
            expect(asksSettingsChange(chip.question)).toBe(false);
            expect(
              asksSettingsChange(chip.question, {hasSuggestion: true}),
            ).toBe(false);
            expect(settingsRecompute(chip.question)).toBeUndefined();
          }
        }
      }
    }
  });
});
