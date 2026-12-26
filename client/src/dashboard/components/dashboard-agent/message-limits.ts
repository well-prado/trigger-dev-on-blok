// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/dashboard-agent/message-limits.ts.
/**
 * Caps on one message to the agent, shared by the composer and the two server paths a message
 * can arrive through. Generous for a real question with a pasted stack trace, stingy for a dump:
 * an unbounded paste is a large model bill and a permanently fat transcript.
 */

/** ~2 pages of text, or a long stack trace. */
export const MAX_MESSAGE_CHARS = 8_000;
