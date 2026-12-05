import { HeadObjectCommand } from "@aws-sdk/client-s3";

import { getRedisCacheClient } from "../../../infrastructure/redis/redis.config.js";
import getS3, {
  bucketName,
} from "../../../infrastructure/storage/s3.config.js";
import prisma from "../../../infrastructure/database/prisma.config.js";

import HttpError from "../../../infrastructure/http/utils/http-error.util.js";
import { makeJobId } from "../../../shared/make-job-id.util.js";

import imageModerationQueue from "../../moderation/queues/image-moderation.queue.js";

interface RequestProfilePictureUpdateInput {
  userId: string;
  objectKey: string;
}

type UploadFingerprint = {
  eTag: string | null;
  contentLength: number | null;
};

const requestProfilePictureUpdate = async ({
  userId,
  objectKey,
}: RequestProfilePictureUpdateInput) => {
  if (
    !new RegExp(
      `^profilePictures\\/temp\\/${userId}\\/[a-zA-Z0-9_.-]+\\.(png|jpg|jpeg)$`,
      "i",
    ).test(objectKey)
  ) {
    throw new HttpError("Invalid object key", 400);
  }

  let uploadFingerprint: UploadFingerprint;

  try {
    const headResult = await getS3().send(
      new HeadObjectCommand({
        Bucket: bucketName,
        Key: objectKey,
      }),
    );

    uploadFingerprint = {
      eTag: headResult.ETag ?? null,
      contentLength: headResult.ContentLength ?? null,
    };
  } catch {
    throw new HttpError("Uploaded image could not be verified", 400);
  }

  await prisma.userProfile.update({
    where: { userId },
    data: { profilePictureKey: objectKey },
  });

  await getRedisCacheClient().del(`user:${userId}`);

  await imageModerationQueue.add(
    "PROFILE_PICTURE",
    {
      userId,
      objectKey,
      uploadFingerprint,
    },
    {
      removeOnComplete: true,
      removeOnFail: false,
      jobId: makeJobId(
        "imageModeration",
        "PROFILE_PICTURE",
        userId,
        objectKey,
        uploadFingerprint.eTag ?? "no-etag",
        uploadFingerprint.contentLength ?? "no-size",
      ),
    },
  );

  return { message: "Profile picture update submitted" };
};

export default requestProfilePictureUpdate;
