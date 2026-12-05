import dotenv from "dotenv";

import type { LLMFeature, LLMProvider } from "./services/llm-gateway.types.js";

import { llmGatewayConfigSchema } from "./validations/llm-gateway.schema.js";
import { supportedProviders } from "../config/validations/shared.js";

dotenv.config();

const llmGatewayConfig = llmGatewayConfigSchema.parse(process.env);

const getLlmFeatureRoute = (feature: LLMFeature) =>
  llmGatewayConfig.routes[feature];

const getLlmProviderApiKey = (provider: LLMProvider) =>
  llmGatewayConfig.apiKeys[provider];

const getConfiguredLlmProviders = () => {
  const providers = new Set<LLMProvider>();

  for (const route of Object.values(llmGatewayConfig.routes)) {
    providers.add(route.primary.provider);

    if (route.fallback) providers.add(route.fallback.provider);
  }

  return [...providers];
};

export {
  getConfiguredLlmProviders,
  getLlmFeatureRoute,
  getLlmProviderApiKey,
  llmGatewayConfig,
  supportedProviders,
};
