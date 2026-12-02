import picomatch from "picomatch";
import { z } from "zod";
import { BEHAVIOURAL_DENY, sameActor } from "../../shared.js";
import type { Classifier, PrFile, Verdict } from "../../types.js";
import { PYTHON_STDLIB_MODULES } from "./python-stdlib.js";

const glob = z.string().min(1);

export const reversibilityPolicyConfigSchema = z.strictObject({
  category: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "category names are kebab-case").default("r0"),
  requiredClass: z.enum(["R0", "R1", "R2", "R3"]).default("R0"),
  branchPrefixes: z.array(z.string().min(1)).min(1),
  authors: z.array(z.string().min(1)).default([]),
  maxChangedLines: z.number().int().positive(),
  allowedPaths: z.array(glob).min(1),
  newFileGlobs: z.array(glob).default([]),
  protectedPaths: z.array(glob).default([]),
  denyStdlibShadowing: z.boolean().default(false),
});

export type ReversibilityPolicyConfig = z.infer<typeof reversibilityPolicyConfigSchema>;

/**
 * The PR body's declared reversibility class, e.g. `- **Class:** R0`.
 * Identical to `_CLASS_RE` in clotho's auto_revert.py: first match wins.
 */
const CLASS_RE = /Class\s*[:*\s]*\**\s*(R[0-3])\b/i;

export function parseDeclaredClass(body: string): string | null {
  const m = CLASS_RE.exec(body ?? "");
  return m?.[1] ? m[1].toUpperCase() : null;
}

const MAX_LISTED = 10;

type Matcher = (path: string) => boolean;

const never: Matcher = () => false;

/** Every path a file change touches. Renames are judged on both ends. */
function pathsOf(f: PrFile): string[] {
  return f.previousPath && f.previousPath !== f.path ? [f.previousPath, f.path] : [f.path];
}

function shadowsStdlib(f: PrFile): boolean {
  return (
    f.status === "added" &&
    !f.path.includes("/") &&
    f.path.endsWith(".py") &&
    PYTHON_STDLIB_MODULES.has(f.path.slice(0, -".py".length))
  );
}

export const reversibilityPolicy: Classifier<ReversibilityPolicyConfig> = {
  id: "reversibility-policy",
  kind: "eligibility",
  description:
    "Eligible when an agent PR declares the required reversibility class, stays under a size cap and only touches allowed paths or newly added files, mirroring Clotho's R0 auto-merge policy.",
  configSchema: reversibilityPolicyConfigSchema as z.ZodType<ReversibilityPolicyConfig>,

  async run(ctx, cfg): Promise<Verdict> {
    // Allow is case-sensitive: an allow glob should never match more than it says.
    // Denies are case-insensitive: when in doubt, deny.
    const behavioural = picomatch([...BEHAVIOURAL_DENY], { dot: true, nocase: true });
    const isProtected = cfg.protectedPaths.length ? picomatch(cfg.protectedPaths, { dot: true, nocase: true }) : never;
    const isAllowed = picomatch(cfg.allowedPaths, { dot: true });
    const isNewFileOk = cfg.newFileGlobs.length ? picomatch(cfg.newFileGlobs, { dot: true }) : never;

    const reasons: string[] = [];
    const pathReasons: string[] = [];

    if (ctx.files.length === 0) reasons.push("empty-diff");
    if (!cfg.branchPrefixes.some((p) => ctx.headRef.startsWith(p))) reasons.push(`branch:${ctx.headRef}`);
    if (cfg.authors.length && !cfg.authors.some((a) => sameActor(a, ctx.author))) reasons.push(`author:${ctx.author}`);

    const declared = parseDeclaredClass(ctx.body);
    if (declared !== cfg.requiredClass) reasons.push(`declared-class:${declared ?? "undeclared"}`);

    const changed = ctx.files.reduce((n, f) => n + f.additions + f.deletions, 0);
    if (changed > cfg.maxChangedLines) reasons.push(`size:${changed}`);

    for (const f of ctx.files) {
      for (const path of pathsOf(f)) {
        if (behavioural(path)) pathReasons.push(`behavioural:${path}`);
        else if (isProtected(path)) pathReasons.push(`protected:${path}`);
        else if (!(isAllowed(path) || (f.status === "added" && isNewFileOk(path)))) pathReasons.push(`live-path:${path}`);
      }
    }
    if (cfg.denyStdlibShadowing) {
      for (const f of ctx.files) if (shadowsStdlib(f)) pathReasons.push(`shadows-stdlib:${f.path}`);
    }

    const shown = pathReasons.slice(0, MAX_LISTED);
    const more = pathReasons.length - shown.length;
    reasons.push(...shown);
    if (more > 0) reasons.push(`…and ${more} more`);

    if (reasons.length) return { result: "abstain", note: reasons.join("; ") };

    return {
      result: "eligible",
      category: cfg.category,
      evidence: [
        `declared class ${declared}`,
        `${changed} changed line(s) (cap ${cfg.maxChangedLines})`,
        `${ctx.files.length} changed file(s), all allowed`,
      ],
    };
  },
};
