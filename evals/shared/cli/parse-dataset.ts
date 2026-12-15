import { parseArgument } from "./parse-argument.js";

type ParseDatasetOptions<T extends string> = {
  args: string[];
  supportedDatasets: readonly T[];
  defaultDataset: T;
  missingValueMessage: string;
  unsupportedValueMessage: (value: string) => string;
};

const parseDatasetArgument = <T extends string>({
  args,
  supportedDatasets,
  defaultDataset,
  missingValueMessage,
  unsupportedValueMessage,
}: ParseDatasetOptions<T>): T => {
  const datasetArgument = parseArgument(args, "--dataset", missingValueMessage);
  const dataset = datasetArgument ?? defaultDataset;

  if (supportedDatasets.includes(dataset as T)) return dataset as T;

  throw new Error(unsupportedValueMessage(dataset));
};

export { parseDatasetArgument };
