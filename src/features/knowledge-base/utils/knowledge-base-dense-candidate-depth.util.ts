const knowledgeBaseDenseCandidateOversampleFactor = 5;
const knowledgeBaseDenseMinimumCandidateDepth = 101;

const getKnowledgeBaseDenseCandidateDepth = (resultLimit: number) =>
  Math.max(
    resultLimit * knowledgeBaseDenseCandidateOversampleFactor,
    knowledgeBaseDenseMinimumCandidateDepth,
  );

export { getKnowledgeBaseDenseCandidateDepth };
