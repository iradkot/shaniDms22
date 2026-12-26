import React from 'react';
import {Pressable, Text, View, StyleSheet} from 'react-native';
import type {Marker} from './timeline';
import {contextHours, type activeContext} from './eventContext';
import {stamp, blue, purple} from './Plot';
import {styles as s} from './styles';

interface Props {
  context: ReturnType<typeof activeContext>;
  visible: Marker[];
  cursor: number;
  he: boolean;
  select: (marker: Marker) => void;
}
export function ActiveEvents({context, visible, cursor, he, select}: Props) {
  const {markers, iob, cob, bolus} = context;
  const tr = (h: string, en: string) => (he ? h : en);
  const row = [s.row, he && s.reverse];
  const total = (
    name: string,
    p: typeof iob,
    unit: string,
    digits: number,
    color: string,
  ) => (
    <View style={s.grow}>
      <Text style={[s.label, {color}]}>
        {name} {p ? p.y.toFixed(digits) + ' ' + unit : '—'}
      </Text>
      <Text style={s.muted}>
        {p ? stamp(p.x) : tr('חסר דיווח עדכני', 'No recent reading')}
      </Text>
    </View>
  );
  return (
    <View style={s.panel} testID="explorer-loads">
      <View style={row}>
        {total('IOB', iob, 'U', 2, purple)}
        {total('COB', cob, 'g', 1, blue)}
      </View>
      {bolus && (
        <Text style={s.muted}>
          {tr('בולוס', 'Bolus')} {bolus.y.toFixed(2)} U
          {typeof bolus.basal === 'number' && Number.isFinite(bolus.basal)
            ? ' · ' + tr('בזאל', 'Basal') + ' ' + bolus.basal.toFixed(2) + ' U'
            : ''}
        </Text>
      )}
      {markers.size > 0 ? (
        <>
          <Text style={s.label}>
            {tr('אירועים אפשריים', 'Possible events')} ·{' '}
            {tr(
              'עד ' + contextHours + ' שעות לפני הסמן',
              'Last ' + contextHours + 'h at cursor',
            )}
          </Text>
          <Text style={s.muted}>
            {tr(
              'מוצגת הכמות שנרשמה. אין דיווח יתרה לכל אירוע.',
              'Recorded amounts only. Per-event remainders unavailable.',
            )}
          </Text>
          {Array.from(markers).map((m, i) => {
            const index = visible.indexOf(m),
              meal = m.kind === 'carb',
              color = meal ? blue : purple;
            const age = Math.floor((cursor - m.time) / 60000);
            return (
              <Pressable
                testID={'explorer-related-' + i}
                key={i}
                accessibilityRole="button"
                onPress={() => select(m)}
                style={({pressed}) => [row, styles.item, pressed && s.pressed]}>
                <Text style={[s.label, {color}]}>
                  {index < 0 ? '↗' : '#' + (index + 1)}
                </Text>
                <View style={s.grow}>
                  <Text numberOfLines={1} style={s.label}>
                    {meal
                      ? m.label || tr('ארוחה', 'Meal')
                      : tr('בולוס', 'Bolus')}
                  </Text>
                  <Text style={s.muted}>{stamp(m.time)}</Text>
                </View>
                <Text style={s.muted}>
                  {he ? 'לפני ' + age + ' דק׳' : age + 'm ago'}
                </Text>
                <Text style={[s.label, styles.amount, {color}]}>
                  {m.value + (meal ? ' g' : ' U')}
                </Text>
              </Pressable>
            );
          })}
        </>
      ) : (
        <Text style={s.muted}>
          {tr(
            'אין אירועים שניתן לקשר לדיווח בסמן.',
            'No matching events for the readings at the cursor.',
          )}
        </Text>
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  item: {
    minHeight: 44,
    paddingHorizontal: 9,
    backgroundColor: '#1c2c45',
    borderRadius: 9,
  },
  amount: {minWidth: 58},
});
