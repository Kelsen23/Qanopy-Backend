import prisma from "../../../infrastructure/database/prisma.config.js";

import clearUserCache from "../../user/utils/clear-user-cache.util.js";

import resolveUserBanState from "./resolve-user-ban-state.service.js";

interface GetBanInput {
  userId: string;
}

const getBan = async ({ userId }: GetBanInput) => {
  const foundUser = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true },
  });

  if (!foundUser) {
    return {
      ban: null,
      message: "Active ban not found",
    };
  }

  const { activeBan, changed } = await resolveUserBanState(userId);

  if (changed) {
    await clearUserCache(userId);
  }

  return {
    ban: activeBan,
    message: activeBan ? "Successfully received ban" : "Active ban not found",
  };
};

export default getBan;
