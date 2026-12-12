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

  it('carries the forecast preference and retains a forecast without a measured observation', () => {
    const json = JSON.parse(buildNativeGlucoseAlertConfiguration({
      workspaceScopeId: 'workspace_alpha',
      sourceIdentity: 'a'.repeat(40),
      locale: 'en',
      deliveryMode: 'alarm',
      predictedLowMinutes: 10,
      rules: [],
    }));
    expect(json.predictedLowMinutes).toBe(10);
    const occurrence = {
      id: 'native-alert.prediction',
      workspaceScopeId: 'workspace_alpha',
      occurredAtMs: 1_725_667_200_000,
      forecast: {title: 'Predicted low glucose', body: 'Loop estimates 69.8 mg/dL in about 5 min.'},
    };
    expect(decodeNativeGlucoseAlertOccurrences(JSON.stringify([occurrence]))).toEqual({
      occurrences: [occurrence],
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
