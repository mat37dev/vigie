import { cache } from "react";
import { getDb } from "@/db/client";
import { listPublicPacks } from "./queries";

/**
 * The packs still followed, read once per request: the public header and the page under it (the home cards, the
 * method page) share the same list instead of querying it twice.
 */
export const requestPublicPacks = cache(() => listPublicPacks(getDb()));
