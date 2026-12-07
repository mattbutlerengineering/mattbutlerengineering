import { useState, type ReactNode } from "react";
import { Button, Stack } from "@mattbutlerengineering/rialto";

/** Remounts its demo so a mount-time animation can be watched again. */
export function Replay({ children }: { children: ReactNode }) {
  const [run, setRun] = useState(0);

  return (
    <Stack gap="lg" align="center">
      <div key={run} style={{ inlineSize: "100%", textAlign: "center" }}>
        {children}
      </div>
      <Button size="sm" variant="secondary" onClick={() => setRun((value) => value + 1)}>
        Replay
      </Button>
    </Stack>
  );
}
