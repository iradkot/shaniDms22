import {
  fetchBgDataForDateRangeWithMetadata,
  fetchTreatmentsForDateRangeWithMetadata,
} from '../../../api/apiRequests';
import {
  getNightscoutBaseUrl,
  getNightscoutOwnerUserId,
} from '../../../api/shaniNightscoutInstances';
import type {TrendsRangeThresholds} from '../../../modules/trends';
import {
  deriveWorkspaceIdentity,
  sha1WorkspaceIdentityDigest,
} from '../../../modules/workspaces';
import type {AiWorkspaceScope} from '../../../services/aiMemory/aiWorkspaceScope';
import {fetchEstimatedBasalProfileRange} from '../../../services/insulin/recordedInsulinDataSource';
import {createChatData} from '../../../services/personalChat/data';

export function assertChatWorkspace(workspace: AiWorkspaceScope) {
  const active = deriveWorkspaceIdentity(
    {
      firebaseUserId: getNightscoutOwnerUserId() ?? '',
      nightscoutBaseUrl: getNightscoutBaseUrl() ?? '',
    },
    sha1WorkspaceIdentityDigest,
  );
  if (
    !active.ok ||
    active.value.scope.productUserId !== workspace.productUserId ||
    active.value.scope.workspaceId !== workspace.workspaceId
  ) {
    throw new Error('Nightscout source does not match the active workspace.');
  }
}

export const createNativeChatData = (
  workspace: AiWorkspaceScope,
  assertCurrentSource: () => void,
  thresholds: TrendsRangeThresholds,
) =>
  createChatData({
    thresholds,
    assertCurrentSource: () => {
      assertCurrentSource();
      assertChatWorkspace(workspace);
    },
    glucose: (start, end) =>
      fetchBgDataForDateRangeWithMetadata(new Date(start), new Date(end)),
    treatments: (start, end) =>
      fetchTreatmentsForDateRangeWithMetadata(new Date(start), new Date(end)),
    profile: async (start, end) =>
      (await fetchEstimatedBasalProfileRange(new Date(start), new Date(end)))
        .profile,
  });
