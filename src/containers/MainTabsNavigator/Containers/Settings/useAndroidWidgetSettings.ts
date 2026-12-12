import {useEffect, useRef, useState} from 'react';
import {Platform} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {isRecord} from 'app/modules/shared/values';
import {
  setAndroidWidgetChartStyle,
  setAndroidWidgetLiveModeEnabled,
  setAndroidWidgetRangeHours,
} from 'app/services/androidGlucoseLiveSurface';

const KEY = 'settings.widget.v1';
interface WidgetSettings {
  liveMode: boolean;
  rangeHours: 1 | 3;
  chartStyle: 'line' | 'points';
}

const readSettings = async (): Promise<WidgetSettings> => {
  let stored: unknown;
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (raw) stored = JSON.parse(raw);
  } catch {
    // Absent or unreadable settings use the same field defaults.
  }
  const value = isRecord(stored) ? stored : {};
  return {
    liveMode: typeof value.liveMode === 'boolean' ? value.liveMode : true,
    rangeHours: value.rangeHours === 1 ? 1 : 3,
    chartStyle: value.chartStyle === 'points' ? 'points' : 'line',
  };
};

const apply = (patch: Partial<WidgetSettings>) => {
  if (patch.liveMode !== undefined)
    setAndroidWidgetLiveModeEnabled(patch.liveMode);
  if (patch.rangeHours !== undefined)
    setAndroidWidgetRangeHours(patch.rangeHours);
  if (patch.chartStyle !== undefined)
    setAndroidWidgetChartStyle(patch.chartStyle);
};

export function useAndroidWidgetSettings() {
  const [widget, setWidget] = useState<WidgetSettings>();
  const current = useRef<WidgetSettings | undefined>(undefined);
  const pending = useRef(Promise.resolve());
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    let active = true;
    readSettings().then(value => {
      if (!active) return;
      current.current = value;
      setWidget(value);
      apply(value);
    });
    return () => {
      active = false;
    };
  }, []);

  const updateWidget = (patch: Partial<WidgetSettings>) => {
    if (!current.current) return;
    // Consecutive taps may share a render. Merge into the most recent value.
    const next = {...current.current, ...patch};
    current.current = next;
    setWidget(next);
    apply(patch);
    pending.current = pending.current
      .then(() => AsyncStorage.setItem(KEY, JSON.stringify(next)))
      .catch(() => undefined);
  };
  return {widget, updateWidget};
}
