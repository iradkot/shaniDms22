import React from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';
import type {DestinationLocale} from '../destinations';
import {DAILY_OVERVIEW_COPY} from './copy';
import {
  dailyColors,
  dailyOverviewCardStyles as shared,
} from './dailyOverviewCardStyles';
import {DailyIcon} from './DailyIcon';

export const DailyDetailsSheet = ({
  locale,
  title,
  visible,
  onClose,
  children,
}: {
  readonly locale: DestinationLocale;
  readonly title: string;
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly children: React.ReactNode;
}) => {
  if (!visible) {
    return null;
  }
  const rtl = locale === 'he';
  return (
    <Modal transparent visible animationType="fade" onRequestClose={onClose}>
      <SafeAreaProvider style={styles.overlay}>
        <Pressable
          accessible={false}
          style={StyleSheet.absoluteFill}
          onPress={onClose}
        />
        <SafeAreaView
          accessibilityViewIsModal
          onAccessibilityEscape={onClose}
          edges={['left', 'right', 'bottom']}
          style={styles.panel}
          testID="daily-overview-sheet">
          <View style={[shared.row, rtl && shared.reverse, styles.header]}>
            <Text
              accessibilityRole="header"
              style={[shared.title, styles.heading, rtl && shared.rtlText]}>
              {title}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={DAILY_OVERVIEW_COPY[locale].close}
              testID="daily-overview-close"
              style={styles.close}
              onPress={onClose}>
              <DailyIcon name="close" color={dailyColors.ink} locale={locale} />
            </Pressable>
          </View>
          <ScrollView
            style={styles.content}
            contentContainerStyle={styles.inner}>
            {children}
          </ScrollView>
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(7,24,41,0.5)',
  },
  panel: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 620,
    maxHeight: '91%',
    backgroundColor: dailyColors.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
  },
  header: {paddingHorizontal: 18, paddingTop: 12, paddingBottom: 8},
  heading: {fontSize: 21},
  close: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: dailyColors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {flexGrow: 0},
  inner: {paddingHorizontal: 18, paddingBottom: 24, gap: 12},
});
