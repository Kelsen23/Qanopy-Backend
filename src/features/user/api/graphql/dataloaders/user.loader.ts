import DataLoader from "dataloader";

import { getFlattenedUsersByIds } from "../../../services/user-data.service.js";

import sanitizeUser from "../../../../auth/utils/sanitize-user.util.js";

const batchUsers = async (userIds: readonly string[]) => {
  const users = await getFlattenedUsersByIds([...userIds]);

  const userMap: Record<string, unknown> = {};

  users.forEach((user) => {
    userMap[user.id] = sanitizeUser(user);
  });

  return userIds.map((id) => userMap[id]);
};

const createUserLoader = () => new DataLoader(batchUsers);

export default createUserLoader;
