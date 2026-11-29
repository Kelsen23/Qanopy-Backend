import { mergeTypeDefs } from "@graphql-tools/merge";

import rootTypeDefs from "./root.typeDefs.js";
import scalarsTypeDefs from "./common/scalars.typeDefs.js";
import userTypeDefs from "../../../features/user/api/graphql/typeDefs/user.typeDefs.js";
import questionTypeDefs from "../../../features/question/api/graphql/typeDefs/question.typeDefs.js";
import moderationTypeDefs from "../../../features/moderation/api/graphql/typeDefs/moderation.typeDefs.js";

const typeDefs = mergeTypeDefs([
  rootTypeDefs,
  scalarsTypeDefs,
  userTypeDefs,
  questionTypeDefs,
  moderationTypeDefs,
]);

export default typeDefs;
