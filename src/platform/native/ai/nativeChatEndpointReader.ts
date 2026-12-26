import {nativeAuthenticatedBackendClient} from '../../../services/backend/nativeAuthenticatedBackendClient';
import {createChatEndpointReader} from '../../../services/personalChat/external';

export const createNativeChatEndpointReader = (expectedUserId: string) =>
  createChatEndpointReader(
    (path, request) =>
      nativeAuthenticatedBackendClient.requestJson(path, {
        ...request,
        expectedUserId,
      }),
    expectedUserId,
  );
