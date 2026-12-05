import { mergeTypeDefs } from "@graphql-tools/merge";

import userBadgesTypeDefs from "./user.badges.type-defs.js";
import userBaseTypeDefs from "./user.base.type-defs.js";
import userEnumsTypeDefs from "./user.enums.type-defs.js";
import userNotificationsTypeDefs from "./user.notifications.type-defs.js";

const userTypeDefs = mergeTypeDefs([
  userBadgesTypeDefs,
  userEnumsTypeDefs,
  userBaseTypeDefs,
  userNotificationsTypeDefs,
]);

export default userTypeDefs;
