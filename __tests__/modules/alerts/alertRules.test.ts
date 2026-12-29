import {
  ALERT_RULE_TRENDS,
  encodeAlertRuleConditionBounds,
  evaluateAlertRule,
  inferAlertRuleCondition,
  parseClockTime,
  type GlucoseForecastMinutes,
  validateAlertRuleInput,
} from 'app/modules/alerts/domain/alertRules';

describe('alert-rule validation', () => {
  const validRule = {
    name: 'Outside target',
    enabled: true,
    lowerBoundMgDl: 70,
    upperBoundMgDl: 180,
    activeFromMinute: 22 * 60,
    activeToMinute: 6 * 60,
    trend: 'any' as const,
  };

  it('accepts a valid overnight window without changing its facts', () => {
    expect(validateAlertRuleInput(validRule)).toEqual({
      ok: true,
      value: validRule,
    });
  });

  it.each([
    [{...validRule, name: ' '}, 'name-required'],
    [{...validRule, lowerBoundMgDl: 180}, 'glucose-range-order'],
    [{...validRule, lowerBoundMgDl: 0}, 'glucose-out-of-bounds'],
    [{...validRule, activeToMinute: 22 * 60}, 'time-window-empty'],
    [{...validRule, activeFromMinute: 1440}, 'time-out-of-bounds'],
  ] as const)(
    'rejects invalid input with a stable issue code',
    (input, code) => {
      const result = validateAlertRuleInput(input);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.issues.map(issue => issue.code)).toContain(code);
      }
    },
  );

  it.each([
    {forecastMinutes: 5, lowerBoundMgDl: 65, upperBoundMgDl: 1000},
    {forecastMinutes: 10, lowerBoundMgDl: 1, upperBoundMgDl: 170},
    {forecastMinutes: 15, lowerBoundMgDl: 80, upperBoundMgDl: 190},
  ] as const)('accepts forecast conditions with any valid alert bounds', bounds => {
    const forecast = {...validRule, ...bounds};
    expect(validateAlertRuleInput(forecast)).toEqual({ok: true, value: forecast});
  });

  it('requires a supported forecast window and rejects measured trend filters', () => {
    const forecast = {
      ...validRule,
      forecastMinutes: 15 as const,
    };
    for (const invalid of [
      {...forecast, forecastMinutes: 3 as GlucoseForecastMinutes},
      {...forecast, trend: 'single-down' as const},
    ]) {
      const result = validateAlertRuleInput(invalid);
      expect(result).toEqual({
        ok: false,
        issues: [{code: 'invalid-glucose-forecast-rule', field: 'forecastMinutes'}],
      });
    }
  });

  it('requires the forecast condition to match at least one possible Loop value', () => {
    const unreachable = {
      ...validRule,
      lowerBoundMgDl: 10,
      upperBoundMgDl: 1000,
    };
    const forecast = {...unreachable, forecastMinutes: 5 as const};
    expect(validateAlertRuleInput(forecast)).toEqual({
      ok: false,
      issues: [
        {code: 'unreachable-glucose-forecast-bounds', field: 'lowerBoundMgDl'},
      ],
    });
    expect(validateAlertRuleInput({...forecast, upperBoundMgDl: 1001})).toEqual({
      ok: false,
      issues: [{code: 'glucose-out-of-bounds', field: 'upperBoundMgDl'}],
    });
    for (const reachable of [
      {...forecast, lowerBoundMgDl: 11},
      {...forecast, upperBoundMgDl: 999},
      unreachable,
    ]) {
      expect(validateAlertRuleInput(reachable)).toEqual({ok: true, value: reachable});
    }
  });

  it('does not trigger forecast rules from measured glucose', () => {
    const rule = {
      ...validRule,
      upperBoundMgDl: 1000,
      forecastMinutes: 10 as const,
      id: 'forecast-rule',
      triggeredAtMs: [],
    };
    expect(
      evaluateAlertRule(rule, {valueMgDl: 60}, new Date(2026, 0, 1, 23).getTime()),
    ).toEqual({trigger: false, reason: 'forecast-required'});
    expect(
      evaluateAlertRule(
        {...validRule, id: 'forecast_rule_old', triggeredAtMs: []},
        {valueMgDl: 60},
        new Date(2026, 0, 1, 23).getTime(),
      ),
    ).toEqual({trigger: false, reason: 'forecast-required'});
  });

  it('parses exact 24-hour clock input and rejects ambiguous values', () => {
    expect(parseClockTime('06:05')).toBe(365);
    expect(parseClockTime('23:59')).toBe(1439);
    expect(parseClockTime('24:00')).toBeUndefined();
    expect(parseClockTime('6:5')).toBeUndefined();
    expect(parseClockTime('06:05 extra')).toBeUndefined();
  });

  it('evaluates strict glucose boundaries and canonical trend matching', () => {
    const rule = {...validRule, id: 'rule-1', triggeredAtMs: []};
    const evaluatedAtMs = new Date(2026, 0, 1, 23, 0).getTime();

    expect(
      evaluateAlertRule(
        rule,
        {valueMgDl: 70, trend: 'single-down'},
        evaluatedAtMs,
      ),
    ).toEqual({trigger: false, reason: 'inside-range'});
    expect(
      evaluateAlertRule(
        {...rule, trend: 'single-down'},
        {valueMgDl: 69, trend: 'single-up'},
        evaluatedAtMs,
      ),
    ).toEqual({trigger: false, reason: 'trend-mismatch'});
    expect(
      evaluateAlertRule(
        {...rule, trend: 'single-down'},
        {valueMgDl: 69, trend: 'single-down'},
        evaluatedAtMs,
      ),
    ).toEqual({trigger: true, reason: 'outside-range'});
  });

  it.each([
    ['single-down', 69, ['single-down', 'double-down']],
    ['forty-five-down', 69, ['forty-five-down', 'single-down', 'double-down']],
    ['double-down', 69, ['double-down']],
    ['forty-five-up', 181, ['forty-five-up', 'single-up', 'double-up']],
    ['single-up', 181, ['single-up', 'double-up']],
  ] as const)(
    'matches %s at least that steep in the same direction',
    (trend, valueMgDl, expected) => {
      const rule = {...validRule, trend, id: 'rule-1', triggeredAtMs: []};
      const at = new Date(2026, 0, 1, 23).getTime();
      const matched = ALERT_RULE_TRENDS.filter(
        observed =>
          evaluateAlertRule(rule, {valueMgDl, trend: observed}, at).trigger,
      );
      expect([...matched].sort()).toEqual([...expected].sort());
      // Flat and unavailable readings carry no directional trend.
      expect(evaluateAlertRule(rule, {valueMgDl}, at).trigger).toBe(false);
    },
  );

  it('lets a low that becomes urgent break the cooldown once', () => {
    const at = new Date(2026, 0, 1, 23).getTime();
    const decide = (
      valueMgDl: number,
      lastTriggeredValueMgDl?: number,
      bounds: {lowerBoundMgDl?: number; upperBoundMgDl?: number} = {},
    ) =>
      evaluateAlertRule(
        {...validRule, ...bounds, id: 'rule-1', triggeredAtMs: [at - 60_000]},
        {valueMgDl},
        at,
        {
          cooldownMs: 20 * 60_000,
          ...(lastTriggeredValueMgDl === undefined
            ? {}
            : {lastTriggeredValueMgDl}),
        },
      ).trigger;
    expect(decide(53, 68)).toBe(true);
    expect(decide(53, 54)).toBe(true);
    expect(decide(54, 68)).toBe(false);
    expect(decide(45, 53)).toBe(false);
    expect(decide(53)).toBe(false);
    expect(decide(50, 60, {lowerBoundMgDl: 1, upperBoundMgDl: 40})).toBe(false);
  });

  it('encodes a strict below-only rule without changing the persisted shape', () => {
    const bounds = encodeAlertRuleConditionBounds('below', {
      lowerBoundMgDl: 65,
      upperBoundMgDl: 180,
    });
    const rule = {
      ...validRule,
      ...bounds,
      id: 'below-rule',
      triggeredAtMs: [],
    };
    const evaluatedAtMs = new Date(2026, 0, 1, 23, 0).getTime();

    expect(bounds).toEqual({lowerBoundMgDl: 65, upperBoundMgDl: 1000});
    expect(inferAlertRuleCondition(rule)).toBe('below');
    expect(evaluateAlertRule(rule, {valueMgDl: 64}, evaluatedAtMs)).toEqual({
      trigger: true,
      reason: 'outside-range',
    });
    expect(evaluateAlertRule(rule, {valueMgDl: 65}, evaluatedAtMs)).toEqual({
      trigger: false,
      reason: 'inside-range',
    });
    expect(evaluateAlertRule(rule, {valueMgDl: 1001}, evaluatedAtMs)).toEqual({
      trigger: false,
      reason: 'invalid-observation',
    });
  });

  it('encodes a strict above-only rule without changing the persisted shape', () => {
    const bounds = encodeAlertRuleConditionBounds('above', {
      lowerBoundMgDl: 70,
      upperBoundMgDl: 180,
    });
    const rule = {
      ...validRule,
      ...bounds,
      id: 'above-rule',
      triggeredAtMs: [],
    };
    const evaluatedAtMs = new Date(2026, 0, 1, 23, 0).getTime();

    expect(bounds).toEqual({lowerBoundMgDl: 1, upperBoundMgDl: 180});
    expect(inferAlertRuleCondition(rule)).toBe('above');
    expect(evaluateAlertRule(rule, {valueMgDl: 181}, evaluatedAtMs)).toEqual({
      trigger: true,
      reason: 'outside-range',
    });
    expect(evaluateAlertRule(rule, {valueMgDl: 180}, evaluatedAtMs)).toEqual({
      trigger: false,
      reason: 'inside-range',
    });
    expect(evaluateAlertRule(rule, {valueMgDl: 0}, evaluatedAtMs)).toEqual({
      trigger: false,
      reason: 'invalid-observation',
    });
  });

  it('treats legacy two-sided rules as outside-range rules', () => {
    const rule = {...validRule, id: 'legacy-rule', triggeredAtMs: []};
    const evaluatedAtMs = new Date(2026, 0, 1, 23, 0).getTime();

    expect(inferAlertRuleCondition(rule)).toBe('outside-range');
    expect(evaluateAlertRule(rule, {valueMgDl: 69}, evaluatedAtMs)).toEqual({
      trigger: true,
      reason: 'outside-range',
    });
    expect(evaluateAlertRule(rule, {valueMgDl: 181}, evaluatedAtMs)).toEqual({
      trigger: true,
      reason: 'outside-range',
    });
  });

  it('handles overnight windows and cooldown at their exact boundaries', () => {
    const atNight = new Date(2026, 0, 1, 23, 0).getTime();
    const cooldownMs = 20 * 60 * 1000;
    const rule = {
      ...validRule,
      id: 'rule-1',
      triggeredAtMs: [atNight - cooldownMs],
    };

    expect(
      evaluateAlertRule(rule, {valueMgDl: 60, trend: 'single-down'}, atNight, {
        cooldownMs,
      }),
    ).toEqual({trigger: true, reason: 'outside-range'});
    expect(
      evaluateAlertRule(
        {...rule, triggeredAtMs: [atNight - cooldownMs + 1]},
        {valueMgDl: 60, trend: 'single-down'},
        atNight,
        {cooldownMs},
      ),
    ).toEqual({trigger: false, reason: 'cooldown'});

    const atNoon = new Date(2026, 0, 1, 12, 0).getTime();
    expect(
      evaluateAlertRule(rule, {valueMgDl: 60, trend: 'single-down'}, atNoon, {
        cooldownMs,
      }),
    ).toEqual({trigger: false, reason: 'inactive-window'});
  });
});
