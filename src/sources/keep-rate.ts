import type { ReadjustmentRow } from "./readjustment";

/** One source of the chart: the share of its sorted items that was kept, and how many items that share stands on. */
export type KeepRateBar<Row> = { row: Row; rate: number; sorted: number };

/**
 * What the chart of the readjustment page draws, in the order of the rows. A source whose items nobody sorted in the
 * window has no rate, which is not a rate of 0: it gets no bar and is listed apart.
 */
export function keepRateChart<Row extends Pick<ReadjustmentRow, "rate" | "retained" | "discarded">>(
  rows: readonly Row[],
): { bars: KeepRateBar<Row>[]; undecided: Row[] } {
  const bars: KeepRateBar<Row>[] = [];
  const undecided: Row[] = [];
  for (const row of rows) {
    if (row.rate === null) {
      undecided.push(row);
    } else {
      bars.push({ row, rate: row.rate, sorted: row.retained + row.discarded });
    }
  }
  return { bars, undecided };
}
