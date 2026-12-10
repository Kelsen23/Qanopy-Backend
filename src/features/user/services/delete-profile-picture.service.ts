import { getRedisCacheClient } from "../../../infrastructure/redis/redis.config.js";
import prisma from "../../../infrastructure/database/prisma.config.js";

import HttpError from "../../../infrastructure/http/utils/http-error.util.js";
import { makeJobId } from "../../../shared/make-job-id.util.js";

import imageDeletionQueue from "../../media/queues/image-deletion.queue.js";

const deleteProfilePicture = async (userId: string) => {
  const foundUser = await prisma.userProfile.findUnique({
    where: { userId },
    select: { profilePictureKey: true, profilePictureUrl: true },
  });

  if (!foundUser) throw new HttpError("User not found", 404);

  if (foundUser.profilePictureKey) {
    const profilePictureKey = foundUser.profilePictureKey;

    const updatedUser = await prisma.userProfile.update({
      where: { userId },
      data: { profilePictureKey: null, profilePictureUrl: null },
    });

    await getRedisCacheClient().del(`user:${userId}`);
    await getRedisCacheClient().del(`auth:user:${userId}`);

    await imageDeletionQueue.add(
      "DELETE_SINGLE",
      {
        objectKey: profilePictureKey,
      },
      {
        removeOnComplete: true,
        removeOnFail: false,
        jobId: makeJobId("imageDeletion", "DELETE_SINGLE", profilePictureKey),
      },
    );

    return {
      profilePictureKey: updatedUser.profilePictureKey,
      profilePictureUrl: updatedUser.profilePictureUrl,
    };
  }

  if (foundUser.profilePictureUrl) {
    const updatedUser = await prisma.userProfile.update({
      where: { userId },
      data: { profilePictureKey: null, profilePictureUrl: null },
    });

    await getRedisCacheClient().del(`user:${userId}`);
    await getRedisCacheClient().del(`auth:user:${userId}`);

    return {
      profilePictureKey: updatedUser.profilePictureKey,
      profilePictureUrl: updatedUser.profilePictureUrl,
    };
  }

  throw new HttpError("Profile picture already deleted", 400);
};

export default deleteProfilePicture;
