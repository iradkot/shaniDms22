import React from 'react';
import {Alert} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import AddNotificationScreen from '../src/containers/forms/AddNotificationScreen/AddNotificationScreen';
import EditNotificationScreen from '../src/containers/forms/EditNotificationScreen/EditNotificationScreen';
import NotificationForm from '../src/components/forms/NotificationForm/NotificationForm';
import {
  LEGACY_TAB_NAVIGATOR,
  NOTIFICATION_TAB_SCREEN,
  PRODUCT_EXPERIENCE_SCREEN,
} from '../src/constants/SCREEN_NAMES';

const mockReset = jest.fn();
const mockCreate = jest.fn();
const mockUpdate = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({reset: mockReset}),
}));
jest.mock('app/contexts/AppLanguageContext', () => ({
  useAppLanguage: () => ({language: 'en'}),
}));
jest.mock('app/i18n/translations', () => ({
  t: (_locale: string, key: string) => key,
}));
jest.mock(
  'app/components/forms/NotificationForm/NotificationForm',
  () => () => null,
);
jest.mock('app/services/notifications/localNotificationsStore', () => ({
  addNotificationRule: (...args: unknown[]) => mockCreate(...args),
  updateNotificationRule: (...args: unknown[]) => mockUpdate(...args),
}));

const draft = {
  name: 'Example',
  enabled: true,
  trend: 'Flat' as const,
  range_start: 100,
  range_end: 130,
  hour_from_in_minutes: 0,
  hour_to_in_minutes: 90,
};
const original = {...draft, id: 'rule-id', times_called: [], time_read: 0};
let tree: renderer.ReactTestRenderer;
beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => {
  act(() => tree?.unmount());
  jest.restoreAllMocks();
});

test.each([true, false])(
  'saves once per submission and returns to alerts (create %s)',
  async adding => {
    act(() => {
      tree = renderer.create(
        adding ? (
          <AddNotificationScreen />
        ) : (
          <EditNotificationScreen route={{params: original}} />
        ),
      );
    });
    const {notification, onSubmit} =
      tree.root.findByType(NotificationForm).props;
    expect(notification).toBe(adding ? null : original);
    await act(async () => {
      await Promise.all([onSubmit(draft), onSubmit(draft)]);
    });
    expect(mockCreate.mock.calls).toEqual(adding ? [[draft]] : []);
    expect(mockUpdate.mock.calls).toEqual(adding ? [] : [[original.id, draft]]);
    expect(mockReset.mock.calls).toEqual([
      [
        {
          index: 1,
          routes: [
            {name: PRODUCT_EXPERIENCE_SCREEN},
            {
              name: LEGACY_TAB_NAVIGATOR,
              params: {screen: NOTIFICATION_TAB_SCREEN},
            },
          ],
        },
      ],
    ]);
  },
);

test('failed saves retain the form for retry', async () => {
  mockCreate.mockRejectedValueOnce(new Error('write failed'));
  act(() => {
    tree = renderer.create(<AddNotificationScreen />);
  });
  const submit = () =>
    tree.root.findByType(NotificationForm).props.onSubmit(draft);
  await act(async () => {
    await submit();
  });
  expect(Alert.alert).toHaveBeenCalledWith(
    'notificationScreens.saveErrorTitle',
    'write failed',
  );
  expect(mockReset).not.toHaveBeenCalled();
  await act(async () => {
    await submit();
  });
  expect(mockReset).toHaveBeenCalledTimes(1);
});
