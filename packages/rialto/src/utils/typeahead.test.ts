import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// A hand-rolled search misses the repeated-letter step (#15630, #15671).
describe("type-ahead", () => {
  it("is searched only through findTypeaheadMatch", () => {
    const src = join(__dirname, "..");
    const own = readdirSync(src, { recursive: true, encoding: "utf8" }).filter(
      (file) => /\.tsx?$/.test(file) && !/\.(test|stories)\./.test(file)
    );
    // CommandPalette ranks a typed search; it is not a keyboard type-ahead.
    const handRolled = own.filter((file) => {
      const text = readFileSync(join(src, file), "utf8");
      const searches = text.includes("searchText(") && text.includes(".startsWith(");
      const ranksSearch = file.endsWith("CommandPalette.tsx");
      return searches && !ranksSearch && !text.includes("findTypeaheadMatch");
    });
    expect(handRolled).toEqual([]);
  });
});
