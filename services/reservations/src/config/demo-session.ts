import { serviceLog } from "../services/service-log.js";

export interface DemoSessionConfig {
  secret: string;
}

interface DemoSessionConfigInput {
  nodeEnv: string | undefined;
  secret: string | undefined;
}

/**
 * Validates DEMO_SESSION_SECRET. Production refuses to boot without it so a
 * demo token cannot be minted or verified with an empty HMAC key.
 */
export function getDemoSessionConfig(input: DemoSessionConfigInput): DemoSessionConfig {
  const isProduction = input.nodeEnv === "production";
  const secret = input.secret ?? "";

  if (isProduction) {
    if (!secret) {
      throw new Error(
        "DEMO_SESSION_SECRET is required in production. Set this environment variable to a strong random secret."
      );
    }
  } else if (!secret) {
    serviceLog().warn(
      "[WARN] DEMO_SESSION_SECRET is not set. Demo session tokens will use an empty secret — do not deploy this to production."
    );
  }

  return { secret };
}
