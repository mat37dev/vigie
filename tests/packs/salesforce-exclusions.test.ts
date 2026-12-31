import path from "node:path";
import { describe, expect, it } from "vitest";
import { matchItem } from "@/collect/filter";
import { loadPacks } from "@/packs/load";

const pack = (await loadPacks(path.resolve("packs"))).find(({ config }) => config.id === "salesforce")!;

/** Whether an alert with this title, and this excerpt, enters the inbox. */
function passes(sourceId: string, title: string, excerpt = "Salesforce"): boolean {
  const source = pack.sources.find(({ id }) => id === sourceId)!;
  return matchItem({ title, excerpt }, pack.config, source.filter, source.exclude).passes;
}

describe.each(["google-alerts-en", "google-alerts-fr"])("exclusions of %s", (sourceId) => {
  it.each([
    "Salesforce Downgraded at KeyBanc on AI Concerns - TradingView",
    "Salesforce.com Inc (FOO) Chiffre d'affaires - Investing.com",
    "TOUR D’HORIZON DE LA RECHERCHE AUX ÉTATS-UNIS-Adobe, General Motors, Salesforce",
    "Salesforce Stock Is Down 57% and Just Got a Sell Rating",
    "Why Is Salesforce (NYSE: CRM) Stock Up 1% Today?",
    "Prévisions hebdomadaires de l'action Salesforce : le MACD indique une forte dynamique",
    "2026 Salesforce Driver of the Day Award - F1",
  ])("sets aside: %s", (title) => {
    expect(passes(sourceId, title)).toBe(false);
  });

  // News about the products or the company, some of it published by share price sites.
  it.each<[title: string, excerpt?: string]>([
    ["Salesforce va redéposer sa notification HSR pour l'acquisition de Braze - Investing.com"],
    ["Salesforce ouvre des bureaux à Lausanne et Zurich | Zonebourse"],
    ["Salesforce (CRM) Closes $3.6 Billion Fin Deal As Software Pricing Gets Rewritten"],
    ["Salesforce (NYSE:CRM) Offers A Richer Agentforce Edition At The Same Price Point"],
    ["Salesforce shares four key trends shaping enterprise AI in the Philippines for 2027"],
    ["Salesforce lance le modèle Apex 3 dédié au service client", "L'action Salesforce gagne 1,5 % aujourd'hui"],
    ["Agentforce Now Closes “Nearly Half” of Southwest's Daily Chats", "Salesforce stock fell in December"],
  ])("keeps: %s", (title, excerpt) => {
    expect(passes(sourceId, title, excerpt)).toBe(true);
  });
});

it("leaves the financial releases of the official source alone", () => {
  expect(passes("sf-investor-news", "Salesforce raises its stock price target program")).toBe(true);
});
