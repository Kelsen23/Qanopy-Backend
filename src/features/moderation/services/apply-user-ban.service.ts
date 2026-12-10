import getActiveBanState from "./get-active-ban-state.service.js";

import prisma from "../../../infrastructure/database/prisma.config.js";

type BanWriter = Pick<typeof prisma, "ban" | "userStatus">;

type ApplyUserBanInput = {
  userId: string;
  banType: "TEMP" | "PERM";
  title: string;
  reasons?: string[];
  bannedBy: "AI_MODERATION" | "ADMIN_MODERATION";
  durationMs?: number;
  now?: Date;
};

const applyUserBan = async (
  db: BanWriter,
  {
    userId,
    banType,
    title,
    reasons,
    bannedBy,
    durationMs,
    now = new Date(),
  }: ApplyUserBanInput,
) => {
  const { hasActivePermBan } = await getActiveBanState(db, userId, now);
  let hasCreatedBan = false;

  if (banType === "PERM") {
    await db.ban.updateMany({
      where: {
        userId,
        banType: "TEMP",
        isActive: true,
      },
      data: { isActive: false },
    });
  }

  if (!hasActivePermBan) {
    await db.ban.create({
      data: {
        userId,
        title,
        reasons,
        banType,
        isActive: true,
        bannedBy,
        ...(banType === "TEMP" && durationMs
          ? {
              expiresAt: new Date(now.getTime() + durationMs),
              durationMs,
            }
          : {}),
      },
    });

    hasCreatedBan = true;
  }

  const { derivedStatus } = await getActiveBanState(db, userId, now);

  await db.userStatus.update({
    where: { userId },
    data: { status: derivedStatus },
  });

  return { createdBan: hasCreatedBan, status: derivedStatus };
};

export default applyUserBan;
