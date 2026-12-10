import { describe, expect, it } from "vitest";
import { parseDeclaredClass, reversibilityPolicy, reversibilityPolicyConfigSchema } from "./index.js";
import type { PrContext, PrFile } from "../../types.js";
import { added, modified, prContext, renamed } from "../../testing/pr-context.js";

// Shaped like clotho's automerge_policy.json.
const raw = {
  branchPrefixes: ["agent/"],
  maxChangedLines: 200,
  allowedPaths: ["tests/**", "docs/**", "**/*.md", "CLAUDE.md", "prompts/**"],
  newFileGlobs: ["*.py"],
  protectedPaths: ["**/*.json", "Dockerfile", "automerge_policy.py"],
  denyStdlibShadowing: true,
};
const cfg = reversibilityPolicyConfigSchema.parse(raw);

const R0_BODY = "## Reversibility\n\n- **Class:** R0\n- **Reason:** tests only\n";

const run = (files: PrFile[], overrides: Partial<PrContext> = {}, c = cfg) =>
  reversibilityPolicy.run(
    prContext({ files, body: R0_BODY, headRef: "agent/ACCL-1/thing", author: "clotho-bot", ...overrides }),
    c,
  );

const noteOf = async (p: ReturnType<typeof run>) => {
  const v = await p;
  expect(v.result).toBe("abstain");
  return v.result === "abstain" ? (v.note ?? "") : "";
};

describe("reversibility-policy: eligible", () => {
  it("R0 tests-only PR: eligible, category r0 with evidence", async () => {
    const v = await run([modified("tests/test_a.py"), added("tests/test_b.py")]);
    expect(v).toMatchObject({ result: "eligible", category: "r0" });
    expect(v.result === "eligible" && v.evidence).toEqual([
      "declared class R0",
      "14 changed line(s) (cap 200)",
      "2 changed file(s), all allowed",
    ]);
  });

  it("uses the configured category and required class", async () => {
    const c = reversibilityPolicyConfigSchema.parse({ ...raw, category: "low-risk", requiredClass: "R1" });
    const v = await run([modified("docs/a.md")], { body: "Class: r1" }, c);
    expect(v).toMatchObject({ result: "eligible", category: "low-risk" });
  });

  it("an added file matching newFileGlobs is eligible", async () => {
    expect((await run([added("helper.py")])).result).toBe("eligible");
  });
});

describe("reversibility-policy: declared class", () => {
  it("no class declared: abstain, declared-class:undeclared", async () => {
    expect(await noteOf(run([modified("tests/a.py")], { body: "no statement" }))).toBe("declared-class:undeclared");
  });

  it("R1 declared when R0 is required: abstain", async () => {
    expect(await noteOf(run([modified("tests/a.py")], { body: "- **Class:** R1" }))).toBe("declared-class:R1");
  });

  it("parses like clotho's _CLASS_RE: first match, case-insensitive, upper-cased", () => {
    expect(parseDeclaredClass("- **Class:** R0")).toBe("R0");
    expect(parseDeclaredClass("class r2 then Class: R0")).toBe("R2");
    expect(parseDeclaredClass("Class: R4")).toBeNull();
    expect(parseDeclaredClass("")).toBeNull();
  });
});

describe("reversibility-policy: size", () => {
  it("over maxChangedLines: abstain, size:<n>", async () => {
    const big: PrFile = { path: "tests/big.py", status: "modified", additions: 150, deletions: 51 };
    expect(await noteOf(run([big]))).toBe("size:201");
  });

  it("exactly at the cap: eligible", async () => {
    const atCap: PrFile = { path: "tests/big.py", status: "modified", additions: 150, deletions: 50 };
    expect((await run([atCap])).result).toBe("eligible");
  });
});

describe("reversibility-policy: paths", () => {
  it("protected path: abstain even when it is allowed", async () => {
    expect(await noteOf(run([modified("docs/data.json")]))).toBe("protected:docs/data.json");
  });

  it("protected paths match case-insensitively", async () => {
    expect(await noteOf(run([added("dockerfile")]))).toBe("protected:dockerfile");
  });

  it("behavioural paths abstain even when listed in allowedPaths", async () => {
    const note = await noteOf(run([modified("CLAUDE.md"), modified("prompts/x.md")]));
    expect(note).toBe("behavioural:CLAUDE.md; behavioural:prompts/x.md");
  });

  it("a modified file matching only newFileGlobs is live-path", async () => {
    expect(await noteOf(run([modified("helper.py")]))).toBe("live-path:helper.py");
  });

  it("a path outside allowedPaths: live-path", async () => {
    expect(await noteOf(run([modified("src/app.py")]))).toBe("live-path:src/app.py");
  });

  it("allowedPaths match case-sensitively", async () => {
    expect(await noteOf(run([modified("Tests/a.py")]))).toBe("live-path:Tests/a.py");
  });

  it("a rename is judged on both ends", async () => {
    expect(await noteOf(run([renamed("src/a.py", "tests/a.py")]))).toBe("live-path:src/a.py");
    expect(await noteOf(run([renamed("tests/a.py", "src/a.py")]))).toBe("live-path:src/a.py");
  });

  it("lists at most 10 offending paths", async () => {
    const files = Array.from({ length: 13 }, (_, i) => modified(`src/f${i}.py`));
    const note = await noteOf(run(files));
    expect(note).toContain("live-path:src/f9.py");
    expect(note).not.toContain("live-path:src/f10.py");
    expect(note).toContain("…and 3 more");
  });
});

describe("reversibility-policy: branch and author", () => {
  it("wrong branch prefix: abstain", async () => {
    expect(await noteOf(run([modified("tests/a.py")], { headRef: "feature/x" }))).toBe("branch:feature/x");
  });

  it("author filter: another author abstains, a listed one (bot suffix, any case) passes", async () => {
    const c = reversibilityPolicyConfigSchema.parse({ ...raw, authors: ["Clotho-Bot"] });
    expect(await noteOf(run([modified("tests/a.py")], { author: "someone" }, c))).toBe("author:someone");
    expect((await run([modified("tests/a.py")], { author: "clotho-bot[bot]" }, c)).result).toBe("eligible");
  });

  it("empty authors: any author", async () => {
    expect((await run([modified("tests/a.py")], { author: "anyone" })).result).toBe("eligible");
  });
});

describe("reversibility-policy: stdlib shadowing", () => {
  it("json.py added at the root: abstain, shadows-stdlib", async () => {
    expect(await noteOf(run([added("json.py")]))).toBe("shadows-stdlib:json.py");
  });

  it("only root-level added files count", async () => {
    const c = reversibilityPolicyConfigSchema.parse({ ...raw, allowedPaths: ["**"] });
    expect((await run([added("tests/json.py"), modified("json.py")], {}, c)).result).toBe("eligible");
  });

  it("off by default", async () => {
    const c = reversibilityPolicyConfigSchema.parse({ ...raw, denyStdlibShadowing: undefined });
    expect((await run([added("json.py")], {}, c)).result).toBe("eligible");
  });
});

describe("reversibility-policy: several reasons", () => {
  it("empty diff on a wrong branch with no class: every reason listed", async () => {
    expect(await noteOf(run([], { headRef: "main-fix", body: "" }))).toBe(
      "empty-diff; branch:main-fix; declared-class:undeclared",
    );
  });

  it("size, protected, live-path and stdlib together", async () => {
    const big: PrFile = { path: "src/app.py", status: "modified", additions: 300, deletions: 0 };
    const note = await noteOf(run([big, modified("x.json"), added("os.py")], { body: "Class: R2" }));
    expect(note).toBe("declared-class:R2; size:314; live-path:src/app.py; protected:x.json; shadows-stdlib:os.py");
  });
});

describe("reversibility-policy: config schema", () => {
  it("applies defaults", () => {
    expect(cfg).toMatchObject({ category: "r0", requiredClass: "R0", authors: [] });
    const minimal = reversibilityPolicyConfigSchema.parse({
      branchPrefixes: ["agent/"],
      maxChangedLines: 1,
      allowedPaths: ["**"],
    });
    expect(minimal).toMatchObject({ newFileGlobs: [], protectedPaths: [], denyStdlibShadowing: false });
  });

  it("rejects unknown keys", () => {
    expect(reversibilityPolicyConfigSchema.safeParse({ ...raw, r0_paths: ["x"] }).success).toBe(false);
  });

  it("rejects an empty allowedPaths", () => {
    expect(reversibilityPolicyConfigSchema.safeParse({ ...raw, allowedPaths: [] }).success).toBe(false);
  });

  it("rejects missing required keys, a bad class, a non-positive cap and empty branchPrefixes", () => {
    expect(reversibilityPolicyConfigSchema.safeParse({ ...raw, maxChangedLines: undefined }).success).toBe(false);
    expect(reversibilityPolicyConfigSchema.safeParse({ ...raw, requiredClass: "R4" }).success).toBe(false);
    expect(reversibilityPolicyConfigSchema.safeParse({ ...raw, maxChangedLines: 0 }).success).toBe(false);
    expect(reversibilityPolicyConfigSchema.safeParse({ ...raw, branchPrefixes: [] }).success).toBe(false);
  });
});
