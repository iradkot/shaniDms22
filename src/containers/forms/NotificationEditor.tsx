import React from 'react';
import {useFormSubmission} from './useFormSubmission';
import {
  useNavigation,
  type NavigationProp,
  type ParamListBase,
} from '@react-navigation/native';
import {Alert, Platform, ToastAndroid} from 'react-native';
import type {
  NotificationRequest,
  NotificationResponse,
} from 'app/types/notifications';
import {
  LEGACY_TAB_NAVIGATOR,
  PRODUCT_EXPERIENCE_SCREEN,
  NOTIFICATION_TAB_SCREEN,
} from 'app/constants/SCREEN_NAMES';
import NotificationForm from 'app/components/forms/NotificationForm/NotificationForm';
import {
  AddNotificationScreenButton as Button,
  AddNotificationScreenButtonText as ButtonText,
  AddNotificationScreenContainer as Container,
  AddNotificationScreenTitle as Title,
} from './AddNotificationScreen/AddNotificationScreen.style';
import {E2E_TEST_IDS} from 'app/constants/E2E_TEST_IDS';
import {useAppLanguage} from 'app/contexts/AppLanguageContext';
import {t as tr} from 'app/i18n/translations';

type Props = {
  notification: NotificationResponse | null;
  save: (value: NotificationRequest) => Promise<void>;
};

export function NotificationEditor({notification, save}: Props) {
  const navigation = useNavigation<NavigationProp<ParamListBase>>();
  const {language} = useAppLanguage();
  const adding = notification === null;
  const {isSubmitting, onSubmit, submitHandlerRef} =
    useFormSubmission<NotificationRequest>(
      async draft => {
        await save(draft);
        const message = tr(
          language,
          adding
            ? 'notificationScreens.addSuccess'
            : 'notificationScreens.editSuccess',
        );
        if (Platform.OS === 'android') {
          ToastAndroid.show(message, ToastAndroid.SHORT);
        } else {
          Alert.alert(message);
        }
        navigation.reset({
          index: 1,
          routes: [
            {name: PRODUCT_EXPERIENCE_SCREEN},
            {
              name: LEGACY_TAB_NAVIGATOR,
              params: {screen: NOTIFICATION_TAB_SCREEN},
            },
          ],
        });
      },
      error =>
        Alert.alert(
          tr(language, 'notificationScreens.saveErrorTitle'),
          error instanceof Error ? error.message : '',
        ),
    );

  return (
    <Container
      testID={adding ? E2E_TEST_IDS.screens.notificationsAdd : undefined}>
      <Title testID={adding ? E2E_TEST_IDS.notifications.addTitle : undefined}>
        {tr(
          language,
          adding
            ? 'notificationScreens.addTitle'
            : 'notificationScreens.editTitle',
        )}
      </Title>
      <NotificationForm
        onSubmit={onSubmit}
        notification={notification}
        submitHandlerRef={submitHandlerRef}
      />
      <Button
        testID={adding ? E2E_TEST_IDS.notifications.addSubmit : undefined}
        disabled={isSubmitting}
        style={{opacity: isSubmitting ? 0.6 : 1}}
        onPress={() => submitHandlerRef.current?.()}>
        <ButtonText>
          {tr(
            language,
            isSubmitting
              ? 'notificationScreens.saving'
              : adding
              ? 'notificationScreens.addSubmit'
              : 'notificationScreens.editSubmit',
          )}
        </ButtonText>
      </Button>
    </Container>
  );
}
