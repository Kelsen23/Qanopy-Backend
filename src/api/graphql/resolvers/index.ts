import { mergeResolvers } from "@graphql-tools/merge";

import userResolver from "../../../features/user/api/graphql/resolvers/user.resolver.js";
import questionResolver from "../../../features/question/api/graphql/resolvers/question.resolver.js";
import moderationResolver from "../../../features/moderation/api/graphql/resolvers/moderation.resolver.js";

const resolvers = mergeResolvers([
  userResolver,
  questionResolver,
  moderationResolver,
]);

export default resolvers;
