import type { Funnel } from "@/stats/queries";
import { BarChart, type BarChartProps } from "./bar-chart";

export type FunnelChartProps = {
  funnel: Funnel;
  /** The name of each step, such as "Past the filter". */
  labels: Record<keyof Funnel, string>;
  title: string;
  valueText?: BarChartProps["valueText"];
};

/** From the collection to the selection: four bars that shrink, each with its count. */
export function FunnelChart({ funnel, labels, title, valueText }: FunnelChartProps) {
  const steps = (["collected", "passed", "sorted", "kept"] as const).map((step) => ({ label: labels[step], value: funnel[step] }));
  return <BarChart bars={steps} orientation="horizontal" title={title} valueText={valueText} />;
}
