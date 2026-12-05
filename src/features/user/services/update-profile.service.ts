import {
  flattenUser,
  getFlattenedUserById,
  normalizedUserInclude,
} from "./user-data.service.js";

import { getRedisCacheClient } from "../../../infrastructure/redis/redis.config.js";
import prisma from "../../../infrastructure/database/prisma.config.js";

import sanitizeUser from "../../auth/utils/sanitize-user.util.js";
import HttpError from "../../../infrastructure/http/utils/http-error.util.js";

interface UpdateProfileInput {
  userId: string;
  displayName?: string | null;
  bio?: string;
}

const updateProfile = async ({
  userId,
  displayName,
  bio,
}: UpdateProfileInput) => {
  const cachedUser = await getRedisCacheClient().get(`user:${userId}`);
  const foundUser = cachedUser
    ? JSON.parse(cachedUser)
    : await getFlattenedUserById(userId);

  if (!foundUser) throw new HttpError("User not found", 404);

  const data: { displayName?: string | null; bio?: string } = {};

  if (displayName !== undefined && displayName !== foundUser.displayName) {
    data.displayName = displayName;
  }

  if (bio !== undefined && bio !== foundUser.bio) data.bio = bio;

  if (Object.keys(data).length === 0) {
    throw new HttpError("Profile already up to date", 400);
  }

  await prisma.userProfile.update({
    where: { userId },
    data,
  });

  const updatedUser = flattenUser(
    await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: normalizedUserInclude,
    }),
  );

  await getRedisCacheClient().set(
    `user:${updatedUser.id}`,
    JSON.stringify(sanitizeUser(updatedUser)),
    "EX",
    60 * 20,
  );

  return { user: sanitizeUser(updatedUser) };
};

export default updateProfile;
