import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PackQuestion } from "@/components/pack-question";
import type { PackConfig } from "@/packs/schema";
import { makePack } from "../helpers/packs";

function paragraphs(config: PackConfig, locale: string): string[] {
  const html = renderToStaticMarkup(createElement(PackQuestion, { config, locale }));
  return [...html.matchAll(/<p[^>]*>(.*?)<\/p>/g)].map(([, text]) => text);
}

describe("PackQuestion", () => {
  it("shows the question of the pack, then its description, in the language of the page", () => {
    const { config } = makePack("demo", []);
    config.question = { fr: "Que choisir ?", en: "What to pick?" };

    expect(paragraphs(config, "fr")).toEqual(["Que choisir ?", "Un pack"]);
    expect(paragraphs(config, "en")).toEqual(["What to pick?", "A pack"]);
  });

  it("shows the description once when the pack has no question", () => {
    const { config } = makePack("demo", []);

    expect(paragraphs(config, "fr")).toEqual(["Un pack"]);
    expect(paragraphs(config, "en")).toEqual(["A pack"]);
  });
});
