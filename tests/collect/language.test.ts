import { describe, expect, it } from "vitest";
import { detectLang, itemLang } from "@/collect/language";

const detect = (title: string, excerpt = "") => detectLang({ title, excerpt });

describe("detectLang", () => {
  it.each([
    "Comment les cybercriminels délèguent leurs attaques à des agents IA",
    "ENGIE réinvente le service client avec Agentforce",
    "Cybersécurité : comment l’IA a changé la donne en 2026",
    "Après le piratage de Gemini, Reuters révèle des tentatives d'intrusion chez Anthropic",
    "Avec Agentforce Coworker, Salesforce propose à chaque collaborateur un coéquipier IA",
    "LA JUSTICE NÉERLANDAISE ORDONNE À META DE SUSPENDRE LA VENTE DE SES LUNETTES",
  ])("recognises a French title: %s", (title) => {
    expect(detect(title)).toBe("fr");
  });

  it.each([
    "What does the new Apex User Mode Default mean for you?",
    "How to Control What AI Agents Can Access in Salesforce",
    "Salesforce Gave Up the Screen. Now It Needs the Why.",
    "I don't need AI to build me a new app. I need it to make Jira bearable",
    "Restrict the Agent, Not the User: Protecting Your Org with Agent Identity",
  ])("recognises an English title: %s", (title) => {
    expect(detect(title)).toBe("en");
  });

  it.each([
    ["a version number", "v9.6.3"],
    ["nothing but names", "Agentforce Coworker"],
    ["an empty text", ""],
    ["hashtags", "FENCED #apexlegends - YouTube"],
    ["a name that holds English words", "Game of Thrones : la saison 9"],
    ["as much French as English", "La démo de Claudeforce. The #1 AI meets the #1 CRM."],
    ["words that both languages write", "Impact 2027 : on point, six questions, long format"],
    ["the abbreviations that look like words", "US, IT, OR"],
  ])("does not decide on %s", (_, title) => {
    expect(detect(title)).toBeNull();
  });

  it.each([
    ["Spanish", "Salesforce lanza la nueva versión de Agentforce para las empresas que quieren un agente"],
    ["Italian", "Salesforce presenta la nuova piattaforma per le aziende che vogliono un agente"],
    ["Portuguese", "Como a Salesforce ajuda as empresas que usam um agente de IA para vender mais"],
    ["Italian with an elision", "L'IA è ovunque. La scalabilità enterprise no."],
    ["Italian with an article that French has too", "Azioni Salesforce e Snowflake: perché la Borsa le divide"],
    ["Portuguese with French accents", "Salesforce destaca inteligência artificial agêntica para tornar o atendimento mais eficiente"],
    ["Dutch with a French accent", "De officiële thuisbasis van de Formule 1"],
    ["Italian with two French words", "Ricavi OpenAI sotto le attese, il Financial Times dice 50 miliardi"],
    ["Portuguese with a French word", "Casamento entre agentes da OpenAI expõe riscos de humanizar a inteligência artificial"],
    ["German", "Leonteq Securities AG Mini Future 2026-open end auf Salesforce: was ist das und für wen"],
    ["Dutch", "Wat is Agentforce en hoe werkt het in de praktijk voor een bedrijf"],
    ["Japanese", "「今朝のサマリーを教えて」のひとことで朝の商談準備を自動化：Claude Code から Salesforce をつなぐ"],
    ["Russian", "Salesforce и Google объявили о партнёрстве in the cloud for the enterprise"],
  ])("does not take %s for French or English", (_, title) => {
    expect(detect(title)).toBeNull();
  });

  it("reads the excerpt when the title says nothing", () => {
    expect(detect("Agentforce Coworker", "Découvrez comment les agents modernisent les opérations commerciales.")).toBe("fr");
    expect(detect("Agentforce Coworker", "See how agents take on the work that your team does not want to do.")).toBe("en");
  });

  it("does not decide when the title and the excerpt say different languages", () => {
    const french = "Découvrez comment les agents modernisent les opérations commerciales.";
    expect(detect("What does the new Apex User Mode mean for you?", french)).toBeNull();
  });
});

describe("itemLang", () => {
  it("is the language found, whatever the one of the source", () => {
    const french = { title: "Comment les entreprises préparent leurs agents", excerpt: "" };
    const english = { title: "How to Apply Least Privilege to a Custom Server", excerpt: "" };
    expect(itemLang(french, "en")).toBe("fr");
    expect(itemLang(english, "fr")).toBe("en");
    expect(itemLang(english, "en")).toBe("en");
  });

  it("is the one of the source in doubt", () => {
    expect(itemLang({ title: "v9.6.3", excerpt: "" }, "fr")).toBe("fr");
    expect(itemLang({ title: "v9.6.3", excerpt: "" }, "en")).toBe("en");
  });
});
