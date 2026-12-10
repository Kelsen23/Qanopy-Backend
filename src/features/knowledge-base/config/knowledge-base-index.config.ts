import dotenv from "dotenv";

import { knowledgeBaseIndexEnvSchema } from "../validations/config/knowledge-base-index.schema.js";

dotenv.config();

const env = knowledgeBaseIndexEnvSchema.parse(process.env);

const knowledgeBaseIndexConfig = {
  chunkTargetTokens: env.KNOWLEDGE_BASE_CHUNK_TARGET_TOKENS,
  chunkOverlapTokens: env.KNOWLEDGE_BASE_CHUNK_OVERLAP_TOKENS,
  embeddingBatchSize: env.KNOWLEDGE_BASE_EMBEDDING_BATCH_SIZE,
};

export default knowledgeBaseIndexConfig;
