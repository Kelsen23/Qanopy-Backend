const parseArgument = (
  args: string[],
  name: string,
  missingValueMessage = `Missing value for ${name}`,
): string | undefined => {
  const argumentIndex = args.findIndex((arg) => arg === name);

  if (argumentIndex >= 0) {
    const value = args[argumentIndex + 1];

    if (!value || value.startsWith("--") || !value.trim()) {
      throw new Error(missingValueMessage);
    }

    return value;
  }

  const inlineArgument = args.find((arg) => arg.startsWith(`${name}=`));
  const inlineValue = inlineArgument?.slice(name.length + 1);

  if (inlineArgument && !inlineValue?.trim()) {
    throw new Error(missingValueMessage);
  }

  return inlineValue;
};

export { parseArgument };
