const STORAGE_KEY = "mbe-hospitality-demo-session";

export interface DemoSessionState {
  readonly token: string;
  readonly sessionId: string;
  readonly venueId: string;
  readonly slug: string;
  readonly expiresAt: string;
}

export function readDemoSession(): DemoSessionState | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DemoSessionState;
    if (!parsed.token || !parsed.venueId) return null;
    if (Date.parse(parsed.expiresAt) <= Date.now()) {
      sessionStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function writeDemoSession(session: DemoSessionState): void {
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session));
}

export function clearDemoSession(): void {
  sessionStorage.removeItem(STORAGE_KEY);
}

export function isDemoSessionActive(): boolean {
  return readDemoSession() !== null;
}

/** Demo bearer when a sandbox session is live; otherwise null so Auth0 can supply the staff token. */
export function demoAccessToken(): string | null {
  return readDemoSession()?.token ?? null;
}

export async function startDemoSession(apiBase: string): Promise<DemoSessionState> {
  const existing = readDemoSession();
  if (existing) return existing;
  const response = await fetch(`${apiBase}/public/v1/demo/sessions`, { method: "POST" });
  if (!response.ok) throw new Error("Could not start the demo");
  const body = (await response.json()) as { data: DemoSessionState };
  writeDemoSession(body.data);
  void fetch(`${apiBase}/public/v1/demo/events`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "demo_start" }),
  }).catch(() => undefined);
  return body.data;
}

export async function resetDemoSession(apiBase: string): Promise<DemoSessionState> {
  const current = readDemoSession();
  if (!current) return startDemoSession(apiBase);
  const response = await fetch(`${apiBase}/public/v1/demo/sessions/reset`, {
    method: "POST",
    headers: { Authorization: `Bearer ${current.token}` },
  });
  if (!response.ok) throw new Error("Could not reset the demo");
  const body = (await response.json()) as { data: DemoSessionState };
  writeDemoSession(body.data);
  return body.data;
}
