import crypto from "crypto";
import { DeleteObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";

import { cacheUser } from "../../auth/services/auth.shared.js";
import moderateFileService from "../../moderation/services/file-moderation.service.js";
import routeNotification from "../../notification/services/route-notification.service.js";
import { flattenUser, normalizedUserInclude } from "./user-data.service.js";

import { getRedisCacheClient } from "../../../infrastructure/redis/redis.config.js";
import getS3, {
  bucketName,
  cloudfrontDomain,
} from "../../../infrastructure/storage/s3.config.js";
import prisma from "../../../infrastructure/database/prisma.config.js";

import moveS3Object from "../../../infrastructure/storage/move-s3-object.util.js";

type UploadFingerprint = {
  eTag: string | null;
  contentLength: number | null;
};

const updateProfilePicture = async (
  userId: string,
  objectKey: string,
  uploadFingerprint?: UploadFingerprint,
) => {
  const foundUser = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true },
  });

  if (!foundUser) throw new Error("User not found");

  const moderationResult = await moderateFileService(
    userId,
    objectKey,
    "PROFILE_PICTURE",
  );

  if (!moderationResult.safe) {
    if (moderationResult.deleted) {
      await routeNotification({
        recipientId: userId,
        event: "REMOVE_CONTENT",
        target: {
          entityType: "USER",
          entityId: userId,
        },
        meta: {
          removalScope: "IMAGE",
          removalReason: "UNSAFE_IMAGE",
          removedResourceType: "PROFILE_PICTURE",
          objectKey,
          contentType: "PROFILE_PICTURE",
        },
      });
    }

    return {
      message: moderationResult.missing
        ? "Profile picture update skipped"
        : "Profile picture contains unsafe content",
      profilePictureUrl: null,
    };
  }

  const currentUser = await prisma.userProfile.findUnique({
    where: { userId },
    select: { profilePictureKey: true },
  });

  if (
    !currentUser ||
    !currentUser.profilePictureKey ||
    currentUser.profilePictureKey !== objectKey
  ) {
    console.warn(
      `Skipped profile picture finalize for user ${userId}: temp key ${objectKey} no longer matched user state`,
    );

    return {
      message: "Profile picture update skipped",
      profilePictureUrl: null,
    };
  }

  if (uploadFingerprint) {
    let currentObject: {
      ETag?: string;
      ContentLength?: number;
    };

    try {
      currentObject = await getS3().send(
        new HeadObjectCommand({
          Bucket: bucketName,
          Key: objectKey,
        }),
      );
    } catch {
      console.warn(
        `Skipped profile picture finalize for user ${userId}: temp key ${objectKey} could not be verified`,
      );

      return {
        message: "Profile picture update skipped",
        profilePictureUrl: null,
      };
    }

    const currentFingerprint = {
      eTag: currentObject.ETag ?? null,
      contentLength: currentObject.ContentLength ?? null,
    };

    if (
      currentFingerprint.eTag !== uploadFingerprint.eTag ||
      currentFingerprint.contentLength !== uploadFingerprint.contentLength
    ) {
      console.warn(
        `Skipped profile picture finalize for user ${userId}: temp key ${objectKey} no longer matched uploaded content`,
      );

      return {
        message: "Profile picture update skipped",
        profilePictureUrl: null,
      };
    }
  }

  const randomImageName = crypto.randomUUID();

  const newObjectKey = `profilePictures/perm/${userId}/${randomImageName}.png`;

  const isMoved = await moveS3Object(objectKey, newObjectKey);

  if (!isMoved) {
    return {
      message: "Profile picture update skipped",
      profilePictureUrl: null,
    };
  }

  const updatedUser = await prisma.userProfile.updateMany({
    where: {
      userId,
      profilePictureKey: objectKey,
    },
    data: { profilePictureKey: newObjectKey },
  });

  if (updatedUser.count === 0) {
    console.warn(
      `Skipped profile picture finalize for user ${userId}: temp key ${objectKey} no longer matched user state`,
    );

    await getS3().send(
      new DeleteObjectCommand({
        Bucket: bucketName,
        Key: newObjectKey,
      }),
    );

    return {
      message: "Profile picture update skipped",
      profilePictureUrl: null,
    };
  }

  const refreshedUser = await prisma.user.findUnique({
    where: { id: userId },
    include: normalizedUserInclude,
  });

  if (refreshedUser) {
    await cacheUser(flattenUser(refreshedUser));
    await getRedisCacheClient().del(`auth:user:${userId}`);
  }

  const profilePictureUrl = `${cloudfrontDomain}/${newObjectKey}`;
  return {
    message: "Successfully updated profile picture",
    profilePictureUrl,
  };
};

export default updateProfilePicture;
