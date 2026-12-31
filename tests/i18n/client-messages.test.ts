import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { clientMessageProblems, type SourceFiles } from "../helpers/client-messages";

function projectFiles(): SourceFiles {
  const files: SourceFiles = {};
  for (const name of readdirSync(path.join(process.cwd(), "src"), { recursive: true, encoding: "utf8" })) {
    if (/\.(tsx?|jsx?)$/.test(name)) {
      const file = `src/${name.replaceAll("\\", "/")}`;
      files[file] = readFileSync(path.join(process.cwd(), file), "utf8");
    }
  }
  return files;
}

const SITE = "src/app/[locale]/layout.tsx";
const MEMBERS = "src/app/[locale]/app/layout.tsx";

describe("the translations sent to the browser", () => {
  const files = projectFiles();

  it("are those its components read, where they are rendered, and no other", () => {
    expect(clientMessageProblems(files)).toEqual([]);
  });

  it("are missed when any one of them is taken away", () => {
    for (const layout of [SITE, MEMBERS]) {
      const list = /namespaces=\{\[([^\]]*)\]\}/.exec(files[layout])?.[1] ?? "";
      const namespaces = [...list.matchAll(/"(\w+)"/g)].map((match) => match[1]);
      expect(namespaces.length, layout).toBeGreaterThan(0);

      for (const namespace of namespaces) {
        const shorter = list.replace(new RegExp(`"${namespace}",?\\s*`), "");
        const without = { ...files, [layout]: files[layout].replace(list, shorter) };
        expect(clientMessageProblems(without), `${layout} without ${namespace}`).toEqual([
          expect.stringContaining(`"${namespace}" is read in the browser but not sent there: add it to the ClientMessages of ${layout}`),
        ]);
      }
    }
  });
});

describe("clientMessageProblems", () => {
  const layout = (namespaces: string[], body = "{children}") =>
    `export default function Layout({ children }) {
       return <html><ClientMessages namespaces={${JSON.stringify(namespaces)}}>${body}</ClientMessages></html>;
     }`;
  const reads = (namespace: string, directive = "") =>
    `${directive}import { useTranslations } from "next-intl"; export const Leaf = () => useTranslations("${namespace}")("x");`;
  const page = (specifier: string) => `import { Leaf } from "${specifier}"; export default () => <Leaf />;`;
  const CLIENT = '"use client";\n';

  it("follows the imports from a page to a component of the browser, and past it", () => {
    const files = {
      "src/app/layout.tsx": layout([]),
      "src/app/page.tsx": page("@/components/server"),
      "src/components/server.tsx": 'export { Leaf } from "./form";',
      "src/components/form.tsx": `${CLIENT}import { useDraft } from "../hooks"; export const Leaf = () => useDraft();`,
      "src/hooks/index.ts": reads("Drafts"),
    };

    expect(clientMessageProblems(files)).toEqual([
      '"Drafts" is read in the browser but not sent there: add it to the ClientMessages of src/app/layout.tsx ' +
        "(src/app/page.tsx → src/components/server.tsx → src/components/form.tsx → src/hooks/index.ts)",
    ]);
    expect(clientMessageProblems({ ...files, "src/app/layout.tsx": layout(["Drafts"]) })).toEqual([]);
  });

  it("follows a component loaded on demand", () => {
    const problems = clientMessageProblems({
      "src/app/layout.tsx": layout([]),
      "src/app/page.tsx": 'const Leaf = dynamic(() => import("@/leaf")); export default () => <Leaf />;',
      "src/leaf.tsx": reads("Sheet", CLIENT),
    });
    expect(problems).toEqual([expect.stringContaining('"Sheet" is read in the browser')]);
  });

  it("asks nothing for what stays on the server, nor for a type", () => {
    expect(
      clientMessageProblems({
        "src/app/layout.tsx": layout([]),
        "src/app/page.tsx": `import type { Leaf } from "@/form"; import { Leaf as Text } from "@/text"; import { Button } from "@/button";`,
        "src/form.tsx": reads("Sheet", CLIENT),
        "src/text.tsx": reads("Home"),
        "src/button.tsx": `${CLIENT}import { save } from "./actions";`,
        "src/actions.ts": '"use server";\nimport { Leaf } from "./text";',
      }),
    ).toEqual([]);
  });

  it("counts only the nearest layout, for its error page too", () => {
    const files = {
      "src/app/layout.tsx": layout(["ErrorPage"]),
      "src/app/error.tsx": reads("ErrorPage", CLIENT),
      "src/app/members/layout.tsx": layout([]),
      "src/app/members/error.tsx": reads("ErrorPage", CLIENT),
    };

    expect(clientMessageProblems(files)).toEqual([expect.stringContaining("the ClientMessages of src/app/members/layout.tsx")]);
  });

  it("points out a namespace nothing reads", () => {
    expect(clientMessageProblems({ "src/app/layout.tsx": layout(["Home"]), "src/app/page.tsx": "export default () => null;" })).toEqual([
      '"Home" is sent by src/app/layout.tsx but nothing reads it in the browser: remove it',
    ]);
  });

  it("refuses a layout that renders something beside its messages", () => {
    const outside = `export default ({ children }) => <><Header /><ClientMessages namespaces={[]}><p /></ClientMessages>{children}</>;`;
    expect(clientMessageProblems({ "src/app/layout.tsx": outside })).toEqual([
      expect.stringContaining("not leave <Header>, {children} out"),
    ]);
  });

  it("refuses what it cannot read rather than passing it", () => {
    const problemsOf = (leaf: string) =>
      clientMessageProblems({ "src/app/layout.tsx": layout([]), "src/app/page.tsx": page("@/leaf"), "src/leaf.tsx": CLIENT + leaf });

    for (const [leaf, reason] of [
      ['import { useTranslations as use } from "next-intl"; export const Leaf = ({ name }) => use(name)("x");', "without a namespace"],
      ['import { useTranslations } from "next-intl"; export const Leaf = () => useTranslations()("Home.x");', "without a namespace"],
      ['import { useMessages } from "next-intl"; export const Leaf = () => useMessages().Home;', "useMessages"],
      ['import * as intl from "next-intl"; export const Leaf = () => intl.useTranslations("Home")("x");', "imports the whole of next-intl"],
      ['export { useTranslations } from "next-intl";', "exports useTranslations again"],
      ['import { NextIntlClientProvider } from "next-intl";', "uses NextIntlClientProvider"],
      ["export const Leaf = () => <ClientMessages namespaces={[]}><p /></ClientMessages>;", "which only a layout may"],
    ]) {
      expect(problemsOf(leaf), leaf).toEqual([expect.stringContaining(reason)]);
    }
  });
});
