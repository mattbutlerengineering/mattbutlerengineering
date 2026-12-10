/**
 * Environment for a CLI adapter subprocess. The child runs model-chosen shell
 * commands, so it gets an allowlist (what a toolchain and the CLI's own auth
 * need) instead of every variable the parent holds. Commits, pushes and PR
 * creation happen in the parent, which keeps its full environment.
 */

export interface EnvAllowlist {
  readonly names: readonly string[];
  readonly prefixes: readonly string[];
}

const TOOLCHAIN_ENV: EnvAllowlist = {
  names: [
    // Process basics. HOME and USER also locate each CLI's stored login.
    ...["PATH", "HOME", "USER", "LOGNAME", "SHELL", "TERM", "COLORTERM"],
    ...["LANG", "LANGUAGE", "TZ", "TMPDIR", "TMP", "TEMP", "CI", "NODE_ENV"],
    // Network and TLS.
    ...["HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "ALL_PROXY"],
    ...["http_proxy", "https_proxy", "no_proxy", "all_proxy"],
    ...["NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "SSL_CERT_DIR"],
    // Node tooling the agent runs inside the worktree.
    ...["NODE_OPTIONS", "NVM_DIR", "NVM_BIN", "PNPM_HOME", "BUN_INSTALL"],
    ...["COREPACK_HOME", "COREPACK_ENABLE_AUTO_PIN"],
  ],
  prefixes: ["LC_", "XDG_"],
};

/** Provider credentials for CLIs that can run any vendor's model. */
export const MODEL_PROVIDER_ENV_NAMES: readonly string[] = [
  ...["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL"],
  ...["OPENAI_API_KEY", "OPENAI_BASE_URL", "OPENROUTER_API_KEY"],
  ...["GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY"],
  ...["GROQ_API_KEY", "XAI_API_KEY", "MISTRAL_API_KEY", "DEEPSEEK_API_KEY"],
  ...["OLLAMA_HOST", "OLLAMA_API_KEY"],
];

/**
 * For Claude Code, whether spawned by the CLI adapter or by the Agent SDK. A
 * subscription login lives under HOME/Keychain; these cover the env-based forms.
 */
export const CLAUDE_AUTH_ENV: EnvAllowlist = {
  names: [
    ...["CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR", "ANTHROPIC_API_KEY"],
    ...["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "ANTHROPIC_CUSTOM_HEADERS"],
    "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC",
  ],
  prefixes: [],
};

/** Returns a new env holding only the toolchain variables and `auth`. */
export function buildCliEnv(source: NodeJS.ProcessEnv, auth: EnvAllowlist): NodeJS.ProcessEnv {
  const names = new Set([...TOOLCHAIN_ENV.names, ...auth.names]);
  const prefixes = [...TOOLCHAIN_ENV.prefixes, ...auth.prefixes];
  return Object.fromEntries(
    Object.entries(source).filter(
      ([name]) => names.has(name) || prefixes.some((prefix) => name.startsWith(prefix))
    )
  );
}
