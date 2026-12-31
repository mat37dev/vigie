import { reportRoute } from "@/report/route";

/** The report of a pack over a period as a CSV file, for a signed-in member. */
export const GET = reportRoute("csv");
