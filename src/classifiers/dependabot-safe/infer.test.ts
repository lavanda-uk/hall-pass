import { describe, expect, it } from "vitest";
import { inferDockerUpdateType, inferNpmUpdateType } from "./infer.js";

// lavanda-uk/clotho PR #213: a single Docker base-image update, which carries no update-type.
const clotho213 = `Bump python from 3.12-slim to 3.15-slim in /ui

Bumps python from 3.12-slim to 3.15-slim.

---
updated-dependencies:
- dependency-name: python
  dependency-version: 3.15-slim
  dependency-type: direct:production
...

Signed-off-by: dependabot[bot] <support@github.com>`;

const bumps = (name: string, from: string, to: string) => `Bump ${name}\n\nBumps ${name} from ${from} to ${to}.\n`;

describe("inferDockerUpdateType", () => {
  it("the clotho #213 message: 3.12-slim → 3.15-slim is minor", () => {
    expect(inferDockerUpdateType(clotho213, "python")).toBe("version-update:semver-minor");
  });

  it.each([
    ["3.12.1-slim", "3.12.2-slim", "version-update:semver-patch"],
    ["20", "22", "version-update:semver-major"],
    ["1.27", "2.0", "version-update:semver-major"],
    ["v1.2.3", "v1.3.0", "version-update:semver-minor"],
    ["3.12-alpine3.20", "3.13-alpine3.20", "version-update:semver-minor"],
  ])("%s → %s is %s", (from, to, want) => {
    expect(inferDockerUpdateType(bumps("node", from, to), "node")).toBe(want);
  });

  it.each([
    ["component count differs", "3.12-slim", "3.12.1-slim"],
    ["suffix differs", "3.12-slim", "3.13-alpine"],
    ["not a version", "bookworm", "trixie"],
    ["a downgrade", "3.13", "3.12"],
    ["no change", "3.13", "3.13"],
    ["a digest tag", "3.12-slim@sha256:aaaa", "3.13-slim@sha256:bbbb"],
  ])("%s: undefined", (_, from, to) => {
    expect(inferDockerUpdateType(bumps("python", from, to), "python")).toBeUndefined();
  });

  it("two conflicting from … to … lines for the same name: undefined", () => {
    const msg = `${bumps("python", "3.12-slim", "3.13-slim")}Bumps python from 3.12-slim to 3.15-slim.\n`;
    expect(inferDockerUpdateType(msg, "python")).toBeUndefined();
  });

  it("the same pair repeated (title and body) is one pair", () => {
    const msg = `Bumps python from 3.12-slim to 3.13-slim\n\nBumps python from 3.12-slim to 3.13-slim.\n`;
    expect(inferDockerUpdateType(msg, "python")).toBe("version-update:semver-minor");
  });

  it("the grouped `Updates `name` from …` form", () => {
    const msg = `Bump the docker group with 2 updates\n\nUpdates \`python\` from 3.12-slim to 3.13-slim\nUpdates \`node\` from 20 to 22\n`;
    expect(inferDockerUpdateType(msg, "python")).toBe("version-update:semver-minor");
    expect(inferDockerUpdateType(msg, "node")).toBe("version-update:semver-major");
  });

  it("only the named dependency is read", () => {
    expect(inferDockerUpdateType(bumps("python", "3.12", "3.13"), "node")).toBeUndefined();
    expect(inferDockerUpdateType(bumps("python", "3.12", "3.13"), "py")).toBeUndefined();
  });

  it("a name with regex metacharacters is matched literally", () => {
    const name = "ghcr.io/org/img+x";
    expect(inferDockerUpdateType(bumps(name, "1.0.0", "1.0.1"), name)).toBe("version-update:semver-patch");
    expect(inferDockerUpdateType(bumps("ghcrXio/org/img+x", "1.0.0", "1.0.1"), name)).toBeUndefined();
  });

  it("no from … to … line: undefined", () => {
    expect(inferDockerUpdateType("Bump python\n\nNo body.", "python")).toBeUndefined();
    expect(inferDockerUpdateType("", "python")).toBeUndefined();
  });
});

// lavanda-uk/lavanda-backstage PR #49: an indirect npm update, which carries no update-type.
const backstage49 = `build(deps): Bump terser from 5.51.2 to 5.51.4 in /backstage

Bumps [terser](https://github.com/terser/terser) from 5.51.2 to 5.51.4.
- [Changelog](https://github.com/terser/terser/blob/master/CHANGELOG.md)

---
updated-dependencies:
- dependency-name: terser
  dependency-version: 5.51.4
  dependency-type: indirect
...

Signed-off-by: dependabot[bot] <support@github.com>`;

const linked = (name: string, from: string, to: string) =>
  `Bump ${name}\n\nBumps [${name}](https://github.com/example/${name}) from ${from} to ${to}.\n`;

describe("inferNpmUpdateType", () => {
  it("npm: the lavanda-backstage #49 terser 5.51.2 → 5.51.4 update is a patch", () => {
    expect(inferNpmUpdateType(backstage49, "terser")).toBe("version-update:semver-patch");
  });

  it("npm: patch, minor and major from the Bumps [x](url) form", () => {
    expect(inferNpmUpdateType(linked("dompurify", "3.4.17", "3.4.18"), "dompurify")).toBe("version-update:semver-patch");
    expect(inferNpmUpdateType(linked("dompurify", "3.4.17", "3.5.1"), "dompurify")).toBe("version-update:semver-minor");
    expect(inferNpmUpdateType(linked("dompurify", "3.4.17", "4.0.0"), "dompurify")).toBe("version-update:semver-major");
  });

  it("npm: the plain Bumps x form and a leading v", () => {
    expect(inferNpmUpdateType(bumps("lodash", "4.17.20", "4.17.21"), "lodash")).toBe("version-update:semver-patch");
    expect(inferNpmUpdateType(bumps("lodash", "v4.17.20", "v4.18.0"), "lodash")).toBe("version-update:semver-minor");
  });

  it("npm: a scoped name", () => {
    expect(inferNpmUpdateType(linked("@backstage/cli", "0.30.1", "0.30.2"), "@backstage/cli")).toBe("version-update:semver-patch");
    expect(inferNpmUpdateType(linked("@backstage/cli", "0.30.1", "0.30.2"), "@backstage/core")).toBeUndefined();
  });

  it("npm: the grouped Updates `x` from form", () => {
    const grouped = "Bumps the npm group with 2 updates.\n\nUpdates `fast-xml-parser` from 5.12.0 to 5.12.1\n\nUpdates `http-proxy-middleware` from 4.2.0 to 4.3.0\n";
    expect(inferNpmUpdateType(grouped, "fast-xml-parser")).toBe("version-update:semver-patch");
    expect(inferNpmUpdateType(grouped, "http-proxy-middleware")).toBe("version-update:semver-minor");
  });

  it("npm: the same pair repeated counts once", () => {
    const msg = linked("terser", "5.51.2", "5.51.4") + "\nUpdates `terser` from 5.51.2 to 5.51.4\n";
    expect(inferNpmUpdateType(msg, "terser")).toBe("version-update:semver-patch");
  });

  it("npm: two conflicting pairs for the same name: undefined", () => {
    const msg = "Updates `terser` from 5.51.2 to 5.51.4\n\nUpdates `terser` from 4.8.0 to 4.8.1\n";
    expect(inferNpmUpdateType(msg, "terser")).toBeUndefined();
  });

  it("npm: a prerelease or build metadata: undefined", () => {
    expect(inferNpmUpdateType(linked("x", "1.2.3", "1.2.4-beta.1"), "x")).toBeUndefined();
    expect(inferNpmUpdateType(linked("x", "1.2.3-beta.1", "1.2.3"), "x")).toBeUndefined();
    expect(inferNpmUpdateType(linked("x", "1.2.3", "1.2.4+build.5"), "x")).toBeUndefined();
  });

  it("npm: a downgrade or equal versions: undefined", () => {
    expect(inferNpmUpdateType(linked("x", "2.0.0", "1.9.9"), "x")).toBeUndefined();
    expect(inferNpmUpdateType(linked("x", "1.2.3", "1.2.3"), "x")).toBeUndefined();
  });

  it("npm: a two-part version: undefined", () => {
    expect(inferNpmUpdateType(linked("x", "1.2", "1.3"), "x")).toBeUndefined();
    expect(inferNpmUpdateType(linked("x", "1.2.3", "1.3"), "x")).toBeUndefined();
  });

  it("npm: a name not present: undefined", () => {
    expect(inferNpmUpdateType(backstage49, "dompurify")).toBeUndefined();
    expect(inferNpmUpdateType(backstage49, "terse")).toBeUndefined();
    expect(inferNpmUpdateType("", "terser")).toBeUndefined();
  });
});
