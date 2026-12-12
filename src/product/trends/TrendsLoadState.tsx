import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {productUiTokens} from '../ui';

interface TrendsLoadStateProps {
  readonly state:
    | {readonly kind: 'loading'}
    | {readonly kind: 'error'; readonly message?: string};
  readonly copy: {
    readonly loading: string;
    readonly failed: string;
    readonly retry: string;
  };
  readonly rtl: boolean;
  readonly testIDPrefix: string;
  readonly onRetry: () => void;
}

export function TrendsLoadState({
  state,
  copy,
  rtl,
  testIDPrefix,
  onRetry,
}: TrendsLoadStateProps) {
  const direction = rtl && styles.rtlText;
  return (
    <View style={styles.stateCard} testID={`${testIDPrefix}-${state.kind}`}>
      {state.kind === 'loading' ? (
        <>
          <ActivityIndicator color={productUiTokens.colors.action} />
          <Text style={[styles.stateText, direction]}>{copy.loading}</Text>
        </>
      ) : (
        <>
          <Text style={[styles.errorText, direction]}>{copy.failed}</Text>
          {state.message && state.message !== copy.failed ? (
            <Text style={[styles.stateText, direction]}>{state.message}</Text>
          ) : null}
          <Pressable
            accessibilityRole="button"
            onPress={onRetry}
            style={({pressed}) => [
              styles.retryButton,
              pressed && styles.pressed,
            ]}
            testID={`${testIDPrefix}-retry`}>
            <Text style={styles.retryText}>{copy.retry}</Text>
          </Pressable>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  rtlText: {textAlign: 'right', writingDirection: 'rtl'},
  pressed: {opacity: productUiTokens.opacity.pressed},
  stateCard: {
    alignItems: 'center',
    backgroundColor: productUiTokens.colors.surface,
    borderRadius: productUiTokens.radii.card,
    marginTop: productUiTokens.spacing.lg,
    padding: productUiTokens.spacing.xl,
  },
  stateText: {
    color: productUiTokens.colors.textMuted,
    fontSize: 14,
    lineHeight: 20,
    marginTop: productUiTokens.spacing.sm,
  },
  errorText: {color: productUiTokens.colors.danger, fontWeight: '700'},
  retryButton: {
    justifyContent: 'center',
    minHeight: 44,
    backgroundColor: productUiTokens.colors.action,
    borderRadius: productUiTokens.radii.pill,
    marginTop: productUiTokens.spacing.md,
    paddingHorizontal: productUiTokens.spacing.lg,
    paddingVertical: productUiTokens.spacing.md,
  },
  retryText: {color: productUiTokens.colors.actionText, fontWeight: '700'},
});
