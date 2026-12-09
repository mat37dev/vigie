import type { Pack, RssSourceConfig, SourceConfig } from "@/packs/schema";

export function makeSource(id: string, overrides: Partial<RssSourceConfig> = {}): RssSourceConfig {
  return {
    id,
    name: `Source ${id}`,
    url: `https://${id}.example.com/feed.xml`,
    type: "rss",
    lang: "en",
    category: "press",
    method: "pull",
    owner: "octocat",
    filter: "terms",
    ...overrides,
  };
}

export function makePack(id: string, sources: SourceConfig[], terms: string[] = ["lwc"]): Pack {
  return {
    config: {
      id,
      name: { fr: id, en: id },
      description: { fr: "Un pack", en: "A pack" },
      terms,
      axes: [
        {
          id: "components",
          name: { fr: "Composants", en: "Components" },
          keywords: { fr: ["composant"], en: ["component"] },
          queries: [],
        },
      ],
      tags: [],
    },
    sources,
  };
}
