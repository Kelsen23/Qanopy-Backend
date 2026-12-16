const getLongestSharedSuffixPrefix = (
  previousText: string,
  currentText: string,
) => {
  const prefixLengths = new Array<number>(currentText.length).fill(0);

  for (
    let index = 1, prefixLength = 0;
    index < currentText.length;
    index += 1
  ) {
    while (
      prefixLength > 0 &&
      currentText[index] !== currentText[prefixLength]
    ) {
      prefixLength = prefixLengths[prefixLength - 1];
    }

    if (currentText[index] === currentText[prefixLength]) prefixLength += 1;
    prefixLengths[index] = prefixLength;
  }

  let sharedLength = 0;
  for (const character of previousText) {
    while (
      sharedLength > 0 &&
      (sharedLength === currentText.length ||
        character !== currentText[sharedLength])
    ) {
      sharedLength = prefixLengths[sharedLength - 1];
    }
    if (character === currentText[sharedLength]) sharedLength += 1;
  }

  return currentText.slice(0, sharedLength);
};

export { getLongestSharedSuffixPrefix };
