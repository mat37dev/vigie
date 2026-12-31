import type { Metadata } from "next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateMetadata as methodMetadata } from "@/app/[locale]/method/page";
import { generateMetadata as homeMetadata } from "@/app/[locale]/page";

/*
 * A build may not know the address its server will have: a container image is built once and started anywhere. Here
 * the variables are those of a build until a page waits for a request, and those of the running server from then on.
 */

const BUILD = "https://build.example.org";
const SERVER = "https://vigie.example.org";

vi.mock("next/server", () => ({
  connection: async () => {
    vi.stubEnv("SITE_URL", SERVER);
  },
}));
vi.mock("next-intl/server", () => ({
  getLocale: async () => "en",
  getTranslations: async () => (key: string) => key,
}));

beforeEach(() => {
  vi.stubEnv("SITE_URL", BUILD);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const pages: Array<[string, string, (props: { params: Promise<{ locale: string }> }) => Promise<Metadata>]> = [
  ["home", "", homeMetadata],
  ["method", "/method", methodMetadata],
];

describe.each(pages)("the metadata of the %s page", (_name, path, generateMetadata) => {
  it("announces the address of the running server, not the one of the build", async () => {
    const metadata = await generateMetadata({ params: Promise.resolve({ locale: "en" }) });

    expect(metadata.alternates).toMatchObject({
      canonical: `${SERVER}/en${path}`,
      languages: { fr: `${SERVER}/fr${path}`, en: `${SERVER}/en${path}` },
    });
    expect(metadata.openGraph).toMatchObject({ url: `${SERVER}/en${path}` });
    // The preview image of the home page included.
    expect(JSON.stringify(metadata)).not.toContain(BUILD);
  });
});
