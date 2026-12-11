import type { Options } from "@anthropic-ai/claude-agent-sdk";

/**
 * OS-level isolation for every Bash command an SDK agent session runs. The tool
 * guard matches command text, which cannot cover what a child process does on
 * the network; the sandbox can. A host without sandbox support fails the
 * session instead of running unconfined.
 */
export const AGENT_SANDBOX: NonNullable<Options["sandbox"]> = {
  enabled: true,
  failIfUnavailable: true,
  // Otherwise the model can opt a command out of the sandbox.
  allowUnsandboxedCommands: false,
  autoAllowBashIfSandboxed: false,
  network: {
    // Package installs only. Pushes and PR creation happen in the parent.
    allowedDomains: ["registry.npmjs.org"],
    strictAllowlist: true,
    // Tests inside a session start local servers.
    allowLocalBinding: true,
  },
};
