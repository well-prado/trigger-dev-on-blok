// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/utils/emailValidation.ts.
import { z } from "zod";

export const MAX_EMAIL_LENGTH = 254;

export const emailSchema = z
  .string()
  .email()
  .max(MAX_EMAIL_LENGTH, `Email must be ${MAX_EMAIL_LENGTH} characters or fewer`);
