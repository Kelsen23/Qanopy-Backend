import { io } from "../socket-server.js";
import { getUserSockets } from "../../redis/services/presence.service.js";
import { registerSubscriber } from "../../redis/redis.pubsub.js";

const CHANNEL = "socket:disconnect";

const initSocketDisconnectSubscriber = () => {
  registerSubscriber(CHANNEL, async (payload) => {
    const userId = typeof payload === "string" ? payload : payload?.userId;

    if (!userId) return;

    const socketIds = await getUserSockets(userId);

    socketIds.forEach((socketId) => {
      io.sockets.sockets.get(socketId)?.disconnect(true);
    });
  });
};

export default initSocketDisconnectSubscriber;
