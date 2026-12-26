// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/CloudProvider.tsx.
export function cloudProviderTitle(provider: "aws" | "digitalocean" | (string & {})) {
  switch (provider) {
    case "aws":
      return "Amazon Web Services";
    case "digitalocean":
      return "Digital Ocean";
    default:
      return provider;
  }
}
