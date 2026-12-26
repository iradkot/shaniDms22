import {createChatEndpointReader} from '../../../services/personalChat/external';
import type {AuthenticatedWebApiClient} from '../api';

export const createBrowserChatEndpointReader = (
  api: Pick<AuthenticatedWebApiClient, 'requestJson'>,
  expectedUserId?: string,
) =>
  createChatEndpointReader(
    (path, request) =>
      api.requestJson(path, {
        ...request,
        ...(expectedUserId === undefined ? {} : {expectedUserId}),
      }),
    expectedUserId,
  );
