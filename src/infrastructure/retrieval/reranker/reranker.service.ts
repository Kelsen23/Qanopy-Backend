import { scoreRerankerPairs } from "./reranker-worker.service.js";

const scoreRerankerTextPairs = (pairs: Array<[string, string]>) =>
  scoreRerankerPairs(pairs);

export { scoreRerankerTextPairs };
