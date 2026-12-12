import React from 'react';
import type {NotificationResponse} from 'app/types/notifications';
import {useUpdateNotification} from 'app/hooks/notifications/useUpdateNotification';
import {NotificationEditor} from '../NotificationEditor';

type Props = {route: {params: NotificationResponse}};

export default function EditNotificationScreen({route}: Props) {
  const {updateNotification} = useUpdateNotification();
  const notification = route.params;
  return (
    <NotificationEditor
      notification={notification}
      save={draft => updateNotification(notification.id, draft)}
    />
  );
}
