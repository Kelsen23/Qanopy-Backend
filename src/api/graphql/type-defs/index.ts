import { mergeTypeDefs } from "@graphql-tools/merge";

import rootTypeDefs from "./root.type-defs.js";
import scalarsTypeDefs from "./common/scalars.type-defs.js";
import userTypeDefs from "../../../features/user/api/graphql/type-defs/user.type-defs.js";
import questionTypeDefs from "../../../features/question/api/graphql/type-defs/question.type-defs.js";
import moderationTypeDefs from "../../../features/moderation/api/graphql/type-defs/moderation.type-defs.js";

const typeDefs = mergeTypeDefs([
  rootTypeDefs,
  scalarsTypeDefs,
  userTypeDefs,
  questionTypeDefs,
  moderationTypeDefs,
]);

export default typeDefs;
