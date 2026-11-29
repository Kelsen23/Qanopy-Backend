import { mergeTypeDefs } from "@graphql-tools/merge";

import moderationEnumsTypeDefs from "./moderation.enums.typeDefs.js";
import moderationQueryTypeDefs from "./moderation.query.typeDefs.js";
import moderationReportTypeDefs from "./moderation.report.typeDefs.js";
import moderationStrikeTypeDefs from "./moderation.strike.typeDefs.js";

const moderationTypeDefs = mergeTypeDefs([
  moderationEnumsTypeDefs,
  moderationReportTypeDefs,
  moderationStrikeTypeDefs,
  moderationQueryTypeDefs,
]);

export default moderationTypeDefs;
