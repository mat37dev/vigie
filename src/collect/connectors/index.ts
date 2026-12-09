import type { SourceConfig } from "@/packs/schema";
import { rssConnector } from "./rss";
import type { Connector } from "./rss";

export { ConnectorError, rssConnector, USER_AGENT } from "./rss";
export type { Connector, ConnectorDeps, RawEntry } from "./rss";

export const connectors: Record<SourceConfig["type"], Connector> = { rss: rssConnector };
