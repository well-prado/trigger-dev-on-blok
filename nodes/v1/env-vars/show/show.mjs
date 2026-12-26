const HIDDEN = "<redacted>";

export default function execute({ variables, opened }) {
  const values = opened.values();
  return {
    variables: variables.map(({ name, isSecret, inRuns, inBuilds }) => ({
      name,
      value: isSecret ? HIDDEN : (values.next().value?.plaintext ?? ""),
      isSecret,
      availability: { runs: inRuns, builds: inBuilds },
    })),
  };
}
