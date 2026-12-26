// From internal-packages/webhook-engine/src/engine/verification/types.ts of Trigger.dev 4.9.10 (Apache-2.0); only where it imports from changed.
import type {
  WebhookVerifierArtifact as VerifierArtifact,
  WebhookVerifierConfig as VerifierConfig,
  WebhookVerifierResult as VerifierResult,
} from "../../core/config.ts";

export type VerifyInput = {
  rawBytes: Uint8Array;
  headers: Record<string, string>; // lower-cased keys, see gotcha
  url: string;
  secret: string; // plaintext signing secret, fail-closed upstream (never empty here)
  nowMs?: number; // injectable clock for deterministic timestamp-tolerance tests
};

export interface SchemeVerifier {
  readonly scheme: VerifierConfig["scheme"];
  verify(config: VerifierConfig, input: VerifyInput): VerifierResult;
}

export type { VerifierArtifact, VerifierConfig, VerifierResult };
