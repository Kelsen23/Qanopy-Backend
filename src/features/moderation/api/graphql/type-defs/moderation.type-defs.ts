import { mergeTypeDefs } from "@graphql-tools/merge";

import moderationEnumsTypeDefs from "./moderation.enums.type-defs.js";
import moderationQueryTypeDefs from "./moderation.query.type-defs.js";
import moderationReportTypeDefs from "./moderation.report.type-defs.js";
import moderationStrikeTypeDefs from "./moderation.strike.type-defs.js";

const moderationTypeDefs = mergeTypeDefs([
  moderationEnumsTypeDefs,
  moderationReportTypeDefs,
  moderationStrikeTypeDefs,
  moderationQueryTypeDefs,
]);

export default moderationTypeDefs;
