const COLLATOR = new Intl.Collator("en-US", { numeric: true });

/** Orders table names and numbers the way staff count them: 2 before 10. */
export const compareTableNames = (a: string, b: string): number => COLLATOR.compare(a, b);
