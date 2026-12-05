import http from "http";

import { Server as SocketServer, Socket } from "socket.io";

import initSocketEmitSubscriber from "./subscribers/socket-emit.subscriber.js";
import initSocketDisconnectSubscriber from "./subscribers/socket-disconnect.subscriber.js";

import decodeSocketToken from "./services/decode-socket-token.service.js";
import { removeUserSocket } from "../redis/services/presence.service.js";

import validateSocketUser from "./services/validate-socket-user.service.js";
import initializeSocketUserSession from "./services/initialize-socket-user-session.service.js";

import initAiAnswerSessionListener from "../../features/ai-answer/api/realtime/ai-answer-session.listener.js";
import initQuestionSessionListener from "../../features/question/api/realtime/question-session.listener.js";

export let io: SocketServer;

const initSocket = (server: http.Server) => {
  io = new SocketServer(server, {
    cors: { origin: "*", methods: ["GET", "POST"] },
  });

  if (!io) {
    console.warn("Socket not ready yet, skipping emit");
    return;
  }

  initSocketEmitSubscriber();
  initSocketDisconnectSubscriber();

  io.use(async (socket: Socket, next) => {
    try {
      const token = socket.handshake.auth.token;

      if (!token) return next(new Error("Not authenticated: no token"));

      const { userId, tokenVersion } = decodeSocketToken(token);
      await validateSocketUser(userId, tokenVersion);

      socket.data.userId = userId;

      return next();
    } catch (error) {
      return next(new Error("Authentication failed"));
    }
  });

  io.on("connection", async (socket: Socket) => {
    try {
      console.log("Socket connected:", socket.id);

      const userId = socket.data.userId;
      if (!userId) {
        socket.disconnect(true);
        return;
      }

      await initializeSocketUserSession(userId, socket.id);

      console.log(`Registering user ${userId} with socket ${socket.id}`);

      initAiAnswerSessionListener(socket);
      initQuestionSessionListener(socket);

      socket.on("disconnect", async () => {
        await removeUserSocket(socket.id);

        console.log("Socket disconnected:", socket.id);
      });
    } catch (error) {
      socket.disconnect(true);
    }
  });
};

export default initSocket;
