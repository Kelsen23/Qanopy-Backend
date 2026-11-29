import { mergeResolvers } from "@graphql-tools/merge";

import commonScalarsResolver from "../../../../../api/graphql/resolvers/common/scalars.resolver.js";
import userBadgesResolver from "./user.badges.resolver.js";
import userBaseResolver from "./user.base.resolver.js";
import userNotificationsResolver from "./user.notifications.resolver.js";

const userResolver = mergeResolvers([
  commonScalarsResolver,
  userBadgesResolver,
  userBaseResolver,
  userNotificationsResolver,
]);

export default userResolver;
