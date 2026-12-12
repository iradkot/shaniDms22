import React from 'react';
import {useAddNotification} from 'app/hooks/notifications/useAddNotification';
import {NotificationEditor} from '../NotificationEditor';

export default function AddNotificationScreen() {
  const {addNotification} = useAddNotification();
  return <NotificationEditor notification={null} save={addNotification} />;
}
