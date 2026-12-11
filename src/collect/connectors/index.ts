import type { SourceConfig } from "@/packs/schema";
import type { Connector } from "./http";
import { rssConnector } from "./rss";
import { secFilingsConnector } from "./sec-filings";
import { stockMoveConnector } from "./stock-move";

export { ConnectorError, USER_AGENT } from "./http";
export type { Connector, ConnectorDeps, ConnectorResult, RawEntry } from "./http";
export { rssConnector } from "./rss";
export { secFilingsConnector } from "./sec-filings";
export { stockMoveConnector } from "./stock-move";

export const connectors: Record<SourceConfig["type"], Connector> = {
  rss: rssConnector,
  "sec-filings": secFilingsConnector,
  "stock-move": stockMoveConnector,
};
