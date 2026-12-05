import removeModeratedContent from "../../../moderation/services/remove-moderated-content.service.js";

import deleteContent from "../core/delete-content.service.js";

const processDeleteContentJob = async (
  jobName: string,
  userId: string,
  targetType: string,
  targetId: string,
) => {
  if (jobName === "REMOVE_MODERATED_CONTENT") {
    await removeModeratedContent(targetType, targetId);
    return;
  }

  await deleteContent(userId, targetType, targetId);
};

export default processDeleteContentJob;
