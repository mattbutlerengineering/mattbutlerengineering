import { describe, it, expect } from "vitest";
import {
  createComponentCallScrubber,
  createHtmlFormScrubber,
  createJsonElementsScrubber,
  createRestatementFilter,
  type ScrubberOptions,
} from "./gen-text-scrub.js";

function run(chunks: string[], options?: ScrubberOptions): string {
  const scrub = createComponentCallScrubber(options);
  return chunks.map((c) => scrub.push(c)).join("") + scrub.flush();
}

describe("createComponentCallScrubber", () => {
  it("passes plain prose through unchanged", () => {
    expect(run(["Monday's slots ", "run every 15 minutes."])).toBe(
      "Monday's slots run every 15 minutes."
    );
  });

  it("drops a raw component call in one chunk", () => {
    expect(run(['Here you go: ReservationList(items=[{"id":1}]) Anything else?'])).toBe(
      "Here you go:  Anything else?"
    );
  });

  it("drops a component call split across chunks, including the name", () => {
    expect(run(["Here: ReservationLi", "st", '(items=[{"a":(1)}', "]) done"])).toBe("Here:  done");
  });

  it("keeps ordinary words that merely precede a parenthesis", () => {
    expect(run(["Tonight (Friday) is full. See OpenTable (partner)."])).toBe(
      "Tonight (Friday) is full. See OpenTable (partner)."
    );
  });

  it("flushes a held identifier fragment at the end", () => {
    expect(run(["Try ReservationList"])).toBe("Try ReservationList");
  });

  it("releases the text of an unbalanced call after a bounded window", () => {
    const filler = "x".repeat(5000);
    const out = run(["See ReservationList(", filler, " and the rest of the reply."]);
    expect(out).toContain(" and the rest of the reply.");
  });

  it("releases an unbalanced call when the stream ends", () => {
    expect(run(["Try ReservationList(items=[1"])).toContain("Try ");
    expect(run(["Try ReservationList(items=[1"])).toContain("items=[1");
  });

  it("resets held text and depth on reset() so step 1's cut-off call spares step 2", () => {
    const scrub = createComponentCallScrubber();
    let out = scrub.push("Step one: ReservationList(items=[1");
    out += scrub.reset();
    out += scrub.push("Monday is open (all day).");
    out += scrub.flush();
    expect(out).toBe("Step one: Monday is open (all day).");
  });

  it("scrubs one-hump catalog names, split across chunks too", () => {
    const options = { knownNames: ["Calendar", "Stack"] };
    expect(run(["Here: Calendar(month=1) ok"], options)).toBe("Here:  ok");
    expect(run(["Here: Calen", "dar", "(month=1) ok"], options)).toBe("Here:  ok");
  });

  it("leaves one-hump names alone when not catalog names or not followed by a paren", () => {
    const options = { knownNames: ["Calendar"] };
    expect(run(["Hello (world). Tuesday(ish) Calendar is nice."], options)).toBe(
      "Hello (world). Tuesday(ish) Calendar is nice."
    );
    expect(run(["Hello Calendar(1)"])).toBe("Hello Calendar(1)");
  });
});

/** Streams each step's chunks through one filter, a step boundary between steps. */
function steps(...chunked: string[][]): string[] {
  const filter = createRestatementFilter();
  return chunked.map((chunks, i) => {
    const text = chunks.map((c) => filter.push(c)).join("");
    return text + (i === chunked.length - 1 ? filter.flush() : filter.endStep());
  });
}

// F35 (docs/ui-quality/chat-scenarios-2026-10-24.md): after a tool call the model
// restated its pre-tool sentence ("…only Monday, October 26 is open…" twice).
describe("createRestatementFilter", () => {
  const PRE = "Only Monday, October 26 is open this week.";

  it.each(["**Done.**", "_Done._", 'He said "done."', "(All done.)", "`Done.`"])(
    "sees a sentence boundary after %s",
    (lead) => {
      expect(steps([PRE], [`${lead} ${PRE}`])[1]).toBe(`${lead} `);
    }
  );

  it("splits an earlier step's sentences after closing markup", () => {
    expect(steps([`**Done.** ${PRE}`], [PRE])[1]).toBe("");
  });

  it.each([
    ["before", "\n\n", " "],
    ["after", " ", "\n\n"],
    ["on both sides of", "\n\n", "\n\n"],
  ])("keeps one paragraph break %s a dropped sentence", (_where, lead, trail) => {
    const text = `Here you go.${lead}${PRE}${trail}Bye.`;
    const expected = lead === " " ? "Here you go. \n\nBye." : "Here you go.\n\nBye.";
    expect(steps([PRE], [text])[1]).toBe(expected);
    expect(steps([PRE], [...text])[1]).toBe(expected);
  });

  it("drops a post-tool sentence that restates the pre-tool one", () => {
    expect(steps([PRE], [PRE, " Here are the open times."])).toEqual([
      PRE,
      "Here are the open times.",
    ]);
  });

  it("drops it when the restatement streams in small chunks", () => {
    const chunks = (PRE + " Pick a time.").match(/.{1,5}/gs)!;
    expect(steps(["Only Monday, ", "October 26 is open this week."], chunks)).toEqual([
      PRE,
      "Pick a time.",
    ]);
  });

  it("counts a sentence differing only in trailing punctuation or whitespace", () => {
    expect(
      steps([PRE], ["Only Monday,  October 26 is open this week!  ", "Anything else?"])
    ).toEqual([PRE, "Anything else?"]);
    expect(
      steps(["Let me check Monday's open times:"], ["Let me check Monday's open times"])
    ).toEqual(["Let me check Monday's open times:", ""]);
  });

  it("keeps two different sentences", () => {
    expect(steps([PRE], ["Only Tuesday, October 27 is open this week."])).toEqual([
      PRE,
      "Only Tuesday, October 27 is open this week.",
    ]);
  });

  it("keeps a legitimately repeated short phrase", () => {
    expect(steps(["Sure thing. Checking now."], ["Sure thing. Monday is open."])).toEqual([
      "Sure thing. Checking now.",
      "Sure thing. Monday is open.",
    ]);
  });

  it("leaves the output unchanged when there was no pre-tool text", () => {
    expect(steps([], [PRE, " Pick a time."])).toEqual(["", `${PRE} Pick a time.`]);
  });

  it("never touches a sentence repeated within one step", () => {
    expect(steps([`${PRE} ${PRE}`])).toEqual([`${PRE} ${PRE}`]);
  });

  describe("a restatement after an earlier sentence on the same line", () => {
    // Trailing whitespace before a dropped final sentence stays; no word is lost.
    const CASES: readonly (readonly [string, string])[] = [
      [`Here you go. ${PRE}`, "Here you go. "],
      [`Pick a time. ${PRE}`, "Pick a time. "],
      [`Got it, here are the times. ${PRE} Pick one.`, "Got it, here are the times. Pick one."],
    ];

    it.each(CASES)("drops it whole: %s", (input, expected) => {
      expect(steps([PRE], [input])).toEqual([PRE, expected]);
    });

    it.each(CASES)("drops it chunked: %s", (input, expected) => {
      expect(steps([PRE], input.match(/.{1,5}/gs)!)).toEqual([PRE, expected]);
    });

    it("keeps a short repeated phrase after a diverged sentence", () => {
      expect(steps(["Sure thing. Checking now."], ["Okay then. Sure thing."])).toEqual([
        "Sure thing. Checking now.",
        "Okay then. Sure thing.",
      ]);
    });
  });

  // #11010: punctuation inside a mid-sentence quote or bracket does not make the
  // lowercase tail a sentence of its own.
  it.each([
    'The sign says "Hurry!" only Monday, October 26 is open this week.',
    "The banner (new!) only Monday, October 26 is open this week.",
  ])("keeps a mid-sentence tail: %s", (text) => {
    expect(steps([PRE], [text])[1]).toBe(text);
    expect(steps([PRE], [...text])[1]).toBe(text);
  });

  it("still drops a lowercase repeat after a quote that ends its line", () => {
    expect(steps([PRE], ['He said "done."\n' + PRE.toLowerCase()])[1]).toBe('He said "done."\n');
  });

  it("still drops a repeat after a mid-sentence tail ends", () => {
    const kept = 'The sign says "Hurry!" so book soon. ';
    expect(steps([PRE], [kept + PRE])[1]).toBe(kept);
  });

  // #11010: markdown in the earlier sentence must not hide a plain-text repeat.
  it.each([
    "Only **Monday, October 26** is open this week.",
    "**Only Monday, October 26 is open this week.**",
    "Only _Monday_, October 26 is `open` this week.",
    "Only ~~Monday~~, October 26 is *open* this week.",
  ])("drops a plain-text repeat of %s", (earlier) => {
    expect(steps([earlier], [PRE])[1]).toBe("");
    expect(steps([earlier], [...PRE])[1]).toBe("");
  });

  it("still drops a repeat that keeps the same markdown", () => {
    const marked = "Only **Monday, October 26** is open this week.";
    expect(steps([marked], [marked])[1]).toBe("");
  });

  it("keeps underscores inside a word", () => {
    const text = "Set the guest_count field before saving.";
    expect(steps(["Set the guestcount field before saving."], [text])[1]).toBe(text);
  });

  it("releases a sentence that starts like the pre-tool one but diverges", () => {
    expect(steps([PRE], ["Only Monday, October 26 has a late seating."])).toEqual([
      PRE,
      "Only Monday, October 26 has a late seating.",
    ]);
  });
});

function runFormScrub(chunks: string[]): string {
  const scrub = createHtmlFormScrubber();
  return chunks.map((c) => scrub.push(c)).join("") + scrub.flush();
}

describe("createHtmlFormScrubber (#13619)", () => {
  it("strips a raw HTML form block in one chunk", () => {
    expect(
      runFormScrub([
        'Please confirm.\n\n<form action="notify_waitlist_party" method="post">\n  <input type="hidden" name="guestName" value="Patel" />\n</form>\nThanks.',
      ])
    ).toBe("Please confirm.\n\n\nThanks.");
  });

  it("strips a raw HTML form block split across arbitrary chunk boundaries", () => {
    expect(
      runFormScrub([
        "Ready. <f",
        "or",
        'm action="x">',
        '<input name="a">',
        "</fo",
        "rm>",
        " Done.",
      ])
    ).toBe("Ready.  Done.");
  });

  it("drops a truncated/unclosed HTML form block on flush and reset", () => {
    const sample =
      'Please confirm.\n\n<form action="notify_waitlist_party" method="post">\n  <input type="hidden" ';
    expect(runFormScrub([sample])).toBe("Please confirm.\n\n");

    const scrub = createHtmlFormScrubber();
    let out = scrub.push('Step 1 <form action="x"><input>');
    out += scrub.reset();
    out += scrub.push("Step 2 is clean (party < 6).");
    out += scrub.flush();
    expect(out).toBe("Step 1 Step 2 is clean (party < 6).");
  });

  it("preserves ordinary prose with angle brackets and unrelated tags", () => {
    expect(runFormScrub(["Wait < 10 minutes for a table < 6 guests. <formal> note."])).toBe(
      "Wait < 10 minutes for a table < 6 guests. <formal> note."
    );
  });
});

function runJsonScrub(chunks: string[]): string {
  const scrub = createJsonElementsScrubber();
  return chunks.map((c) => scrub.push(c)).join("") + scrub.flush();
}

describe("createJsonElementsScrubber (#13621)", () => {
  it("strips a balanced raw elements JSON block in one chunk", () => {
    expect(
      runJsonScrub([
        'Which booking?\n\n{\n  "elements": [\n    { "id": "q1", "type": "Stack", "props": { "title": "A } B" } }\n  ]\n}\nDone.',
      ])
    ).toBe("Which booking?\n\n\nDone.");
  });

  it("strips a raw elements JSON block split across arbitrary chunk boundaries", () => {
    expect(
      runJsonScrub(["Pick one: {", '\n  "elem', 'ents": [', '{"id":"1"}', "]}", " Thanks."])
    ).toBe("Pick one:  Thanks.");
  });

  it("drops a truncated/unclosed elements JSON block on flush and reset", () => {
    const sample =
      'I found two reservations.\n\n{\n  "elements": [\n    {\n      "id": "q-1",\n      "type": "Stack",';
    expect(runJsonScrub([sample])).toBe("I found two reservations.\n\n");

    const scrub = createJsonElementsScrubber();
    let out = scrub.push('Step 1 {"elements": [{"id": "a"');
    out += scrub.reset();
    out += scrub.push("Step 2 is clean.");
    out += scrub.flush();
    expect(out).toBe("Step 1 Step 2 is clean.");
  });

  it("preserves ordinary prose and unrelated braces", () => {
    expect(runJsonScrub(['Note: {foo: "bar"} and {"count": 2}.'])).toBe(
      'Note: {foo: "bar"} and {"count": 2}.'
    );
  });
});
