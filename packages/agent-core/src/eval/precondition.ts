import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { EvalInfrastructureError } from "./run-detection.js";
import type { Task } from "./types.js";

const execFileAsync = promisify(execFile);

/**
 * Checks, before any model call, that the change a task asks for is still
 * missing from the branch its worktree is cut from (#14137). A task whose
 * change already landed can only produce an empty diff. Fails closed: a
 * precondition file that cannot be read is an infrastructure error too.
 */
export async function assertTaskPrecondition(
  task: Task,
  repoPath: string,
  baseBranch: string
): Promise<void> {
  if (task.precondition === undefined) return;
  const { file, absent } = task.precondition;

  let content: string;
  try {
    const { stdout } = await execFileAsync("git", ["show", `${baseBranch}:${file}`], {
      cwd: repoPath,
    });
    content = stdout;
  } catch (err) {
    throw new EvalInfrastructureError(
      `cannot read precondition file ${file} on ${baseBranch}: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  if (content.includes(absent)) {
    throw new EvalInfrastructureError(
      `stale task: ${file} on ${baseBranch} already contains ${absent}, so there is nothing left to change`
    );
  }
}
