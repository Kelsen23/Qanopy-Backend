import dotenv from "dotenv";

import { internalKnowledgeIndexEnvSchema } from "../validations/config/internal-knowledge-index.schema.js";

dotenv.config();

const env = internalKnowledgeIndexEnvSchema.parse(process.env);

const internalKnowledgeIndexConfig = {
  chunkTargetTokens: env.AI_ANSWER_INTERNAL_KNOWLEDGE_CHUNK_TARGET_TOKENS,
  chunkOverlapTokens: env.AI_ANSWER_INTERNAL_KNOWLEDGE_CHUNK_OVERLAP_TOKENS,
  embeddingBatchSize: env.AI_ANSWER_INTERNAL_KNOWLEDGE_EMBEDDING_BATCH_SIZE,
};

export default internalKnowledgeIndexConfig;
