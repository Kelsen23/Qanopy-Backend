import { UserNotificationParams } from "../notification.type.js";

import { getRedisCacheClient } from "../../../infrastructure/redis/redis.config.js";

import queueNotification from "../utils/queue-notification.util.js";

import shouldNotify from "./notification.rules.js";

const maybeQueueNotification = async ({
  recipientId,
  actorId,
  event,
  target,
  meta,
}: UserNotificationParams) => {
  const shouldSendNotification = await shouldNotify({
    recipientId,
    actorId,
    event,
  });

  if (!shouldSendNotification) return;

  const key = `notify:${recipientId}:${event}:${target.entityType}:${target.entityId}:${actorId ?? "system"}`;

  const exists = await getRedisCacheClient().get(key);

  if (exists) return;

  await getRedisCacheClient().set(key, "1", "EX", 30);

  await queueNotification({ recipientId, actorId, event, target, meta });
};

export default maybeQueueNotification;
