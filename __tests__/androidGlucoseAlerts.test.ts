import {
  buildNativeGlucoseAlertConfiguration,
  decodeNativeGlucoseAlertOccurrences,
} from 'app/services/androidGlucoseAlerts';
import type {AlertRule} from 'app/modules/alerts';

const rule: AlertRule = {
  id: 'rule_1725667200000_42',
  name: 'Night low',
  enabled: true,
  lowerBoundMgDl: 65,
  upperBoundMgDl: 1000,
  activeFromMinute: 1320,
  activeToMinute: 420,
  trend: 'any',
  triggeredAtMs: [1_725_667_000_000, 1_725_667_100_000],
};

describe('Android native glucose alert contract', () => {
  it('serializes the exact fields the Kotlin parser reads', () => {
    const json = JSON.parse(
      buildNativeGlucoseAlertConfiguration({
        workspaceScopeId: 'workspace_alpha',
        sourceIdentity: 'a'.repeat(40),
        locale: 'he',
        deliveryMode: 'alarm',
        rules: [rule, {...rule, id: 'rule_2', triggeredAtMs: []}],
      }),
    );
    expect(json).toEqual({
      version: 1,
      workspaceScopeId: 'workspace_alpha',
      sourceIdentity: 'a'.repeat(40),
      locale: 'he',
      deliveryMode: 'alarm',
      rules: [
        {
          id: 'rule_1725667200000_42',
          name: 'Night low',
          enabled: true,
          lowerBoundMgDl: 65,
          upperBoundMgDl: 1000,
          activeFromMinute: 1320,
          activeToMinute: 420,
          trend: 'any',
          lastTriggeredAtMs: 1_725_667_100_000,
        },
        expect.objectContaining({id: 'rule_2', lastTriggeredAtMs: null}),
      ],
    });
  });

  it('keeps forecast rules out of the measured rules that older Android builds read', () => {
    const json = JSON.parse(buildNativeGlucoseAlertConfiguration({
      workspaceScopeId: 'workspace_alpha',
      sourceIdentity: 'a'.repeat(40),
      locale: 'en',
      deliveryMode: 'alarm',
      rules: [
        rule,
        {
          ...rule,
          id: 'forecast_rule_legacy',
          lowerBoundMgDl: 70,
          forecastMinutes: 5,
        },
        {
          ...rule,
          id: 'forecast_rule_low',
          lowerBoundMgDl: 74,
          forecastMinutes: 5,
        },
        {
          ...rule,
          id: 'forecast_rule_high',
          lowerBoundMgDl: 1,
          upperBoundMgDl: 180,
          forecastMinutes: 10,
        },
        {
          ...rule,
          id: 'forecast_rule_range',
          lowerBoundMgDl: 70,
          upperBoundMgDl: 180,
          forecastMinutes: 15,
        },
      ],
    }));
    expect(json.rules).toEqual([expect.objectContaining({id: rule.id})]);
    expect(json.forecastRules).toEqual([
      expect.objectContaining({
        id: 'forecast_rule_legacy',
        lowerBoundMgDl: 70,
        upperBoundMgDl: 1000,
        predictedLowMinutes: 5,
      }),
      expect.objectContaining({
        id: 'forecast_rule_low',
        lowerBoundMgDl: 74,
        upperBoundMgDl: 1000,
        forecastMinutes: 5,
      }),
      expect.objectContaining({
        id: 'forecast_rule_high',
        lowerBoundMgDl: 1,
        upperBoundMgDl: 180,
        forecastMinutes: 10,
      }),
      expect.objectContaining({
        id: 'forecast_rule_range',
        lowerBoundMgDl: 70,
        upperBoundMgDl: 180,
        forecastMinutes: 15,
      }),
    ]);
    expect(json.forecastRules[0]).not.toHaveProperty('forecastMinutes');
    expect(json.forecastMinutes).toBeUndefined();
  });

  it('retains rule-specific and legacy forecast occurrences without a measured observation', () => {
    const occurrence = {
      id: 'native-alert.prediction',
      workspaceScopeId: 'workspace_alpha',
      occurredAtMs: 1_725_667_200_000,
      forecast: {title: 'Predicted low glucose', body: 'Loop estimates 69.8 mg/dL in about 5 min.'},
    };
    const ruleOccurrence = {
      ...occurrence,
      id: 'native-alert.prediction-for-rule',
      ruleId: 'forecast_rule_five',
    };
    expect(decodeNativeGlucoseAlertOccurrences(JSON.stringify([occurrence, ruleOccurrence]))).toEqual({
      occurrences: [occurrence, ruleOccurrence],
      invalidIds: [],
    });
  });

  it('decodes native occurrences and reports malformed ones for removal', () => {
    const valid = {
      id: 'native-alert.3f1c-11',
      workspaceScopeId: 'workspace_alpha',
      occurredAtMs: 1_725_667_200_000,
      valueMgDl: 61,
      observationTrend: 'single-down',
      rule: {
        id: rule.id,
        name: rule.name,
        lowerBoundMgDl: 65,
        upperBoundMgDl: 1000,
        activeFromMinute: 1320,
        activeToMinute: 420,
        trend: 'any',
      },
    };
    const result = decodeNativeGlucoseAlertOccurrences(
      JSON.stringify([
        valid,
        {...valid, id: 'native-alert.flat', observationTrend: null},
        {...valid, id: 'native-alert.broken', valueMgDl: 5000},
      ]),
    );
    expect(result.occurrences).toEqual([
      valid,
      expect.not.objectContaining({observationTrend: expect.anything()}),
    ]);
    expect(result.invalidIds).toEqual(['native-alert.broken']);
    expect(decodeNativeGlucoseAlertOccurrences('not json')).toEqual({
      occurrences: [],
      invalidIds: [],
    });
  });
});
