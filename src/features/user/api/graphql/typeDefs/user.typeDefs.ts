import { mergeTypeDefs } from "@graphql-tools/merge";

import userBadgesTypeDefs from "./user.badges.typeDefs.js";
import userBaseTypeDefs from "./user.base.typeDefs.js";
import userEnumsTypeDefs from "./user.enums.typeDefs.js";
import userNotificationsTypeDefs from "./user.notifications.typeDefs.js";

const userTypeDefs = mergeTypeDefs([
  userBadgesTypeDefs,
  userEnumsTypeDefs,
  userBaseTypeDefs,
  userNotificationsTypeDefs,
]);

export default userTypeDefs;
