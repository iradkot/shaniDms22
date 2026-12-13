import {StyleSheet} from 'react-native';
import {productUiTokens} from '../ui/tokens';

export const dailyColors = {
  background: '#F2F6FB',
  surface: productUiTokens.colors.surface,
  ink: '#172D46',
  muted: '#586F84',
  teal: '#096F78',
  subtle: '#DBF3F2',
  line: '#E1E9F1',
  warning: '#965810',
} as const;

export const dailyOverviewCardStyles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  reverse: {flexDirection: 'row-reverse'},
  rtlText: {textAlign: 'right', writingDirection: 'rtl'},
  ltrText: {writingDirection: 'ltr', fontVariant: ['tabular-nums']},
  card: {
    backgroundColor: dailyColors.surface,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: dailyColors.line,
    padding: 16,
    gap: 12,
  },
  title: {
    fontSize: 16,
    fontWeight: '700',
    color: dailyColors.ink,
    flexShrink: 1,
  },
  small: {fontSize: 12, color: dailyColors.muted},
  compact: {flexShrink: 1},
  compactValue: {
    fontSize: 15,
    fontWeight: '700',
    color: dailyColors.ink,
    writingDirection: 'ltr',
    flexShrink: 1,
  },
  green: {color: dailyColors.teal},
});
