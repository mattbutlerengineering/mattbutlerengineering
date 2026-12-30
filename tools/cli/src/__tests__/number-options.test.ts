/**
 * A limit that is not a number became NaN, and every comparison with NaN is false, so the
 * session ran with no limit at all (#15168).
 */
import type { Command } from "commander";
import { afterEach, describe, expect, it, vi } from "vitest";
import { orchestrateCommand } from "../commands/agent/orchestrate.js";
import { runCommand } from "../commands/agent/run.js";
import { startCommand } from "../commands/agent/session-api.js";
import { loopCommand } from "../commands/loop.js";

/** What the command would have been called with, or the message it refused with. */
async function parse(command: Command, args: string[]) {
  const action = vi.fn();
  let message = "";
  command
    .exitOverride()
    .configureOutput({ writeErr: (text) => (message += text) })
    .action(action);
  await command.parseAsync(args, { from: "user" }).catch(() => undefined);
  return { ran: action.mock.calls.length > 0, options: command.opts(), message };
}

const COMMANDS: readonly (readonly [string, Command, readonly string[]])[] = [
  ["run", runCommand, ["--max-budget", "--max-turns"]],
  ["start", startCommand, ["--max-budget", "--max-turns"]],
  ["orchestrate", orchestrateCommand, ["--max-budget", "--max-turns", "--max-concurrent"]],
  ["loop", loopCommand, ["--max-budget", "--max-turns", "--max-loops"]],
];
const FLAGS = COMMANDS.flatMap(([name, command, flags]) =>
  flags.map((flag) => [name, flag, command] as const)
);

afterEach(() => vi.restoreAllMocks());

describe("agent limits", () => {
  it.each(FLAGS)(
    "%s %s refuses a value that is not a positive number",
    async (_n, flag, command) => {
      for (const value of ["abc", "", "5abc", "NaN", "Infinity", "0", "-1"]) {
        const { ran, message } = await parse(command, ["a task", `${flag}=${value}`]);
        expect(ran, `${flag}=${value}`).toBe(false);
        expect(message).toContain(flag);
        expect(message).toContain("greater than 0");
      }
    }
  );

  it.each(FLAGS)("%s %s passes a valid value on as a number", async (_n, flag, command) => {
    const { ran, options } = await parse(command, ["a task", flag, "7"]);
    const key = flag.replace(/^--/, "").replace(/-(.)/g, (_match, letter) => letter.toUpperCase());
    expect(ran).toBe(true);
    expect(options[key]).toBe(7);
  });

  it("accepts cents in a budget, but only whole turns", async () => {
    expect((await parse(runCommand, ["a task", "--max-budget", "0.25"])).options.maxBudget).toBe(
      0.25
    );
    expect((await parse(runCommand, ["a task", "--max-turns", "2.5"])).ran).toBe(false);
  });
});
