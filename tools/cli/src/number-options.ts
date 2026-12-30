import { InvalidArgumentError } from "commander";

/**
 * Commander option parsers for limits. A bad value has to stop the command: parsed to NaN,
 * it would pass every "over the limit?" check and leave the session with no limit.
 */
export function positiveNumber(raw: string): number {
  const value = raw.trim() === "" ? NaN : Number(raw);
  if (!Number.isFinite(value) || value <= 0)
    throw new InvalidArgumentError("It must be a number greater than 0.");
  return value;
}

export function positiveInteger(raw: string): number {
  const value = positiveNumber(raw);
  if (!Number.isInteger(value))
    throw new InvalidArgumentError("It must be a whole number greater than 0.");
  return value;
}
