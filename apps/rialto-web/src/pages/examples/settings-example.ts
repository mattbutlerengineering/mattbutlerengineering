/**
 * Profile validation for the settings example. Framework-free so the rules
 * can be unit-tested without React.
 */
import { isValidEmail } from "../auth/auth-validation";

export interface ProfileDraft {
  fullName: string;
  email: string;
}

export interface ProfileErrors {
  fullName?: string;
  email?: string;
}

export function validateProfile(draft: ProfileDraft): ProfileErrors {
  const errors: ProfileErrors = {};
  if (!draft.fullName.trim()) errors.fullName = "Full name is required.";
  const email = draft.email.trim();
  if (!email) errors.email = "Email is required.";
  else if (!isValidEmail(email)) errors.email = "Enter a valid email address.";
  return errors;
}
