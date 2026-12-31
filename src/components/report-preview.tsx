import type { ReactNode } from "react";
import type { ReportBlock, TextPart } from "@/report/document";

/*
 * The report as it will look, and as it is copied into a document: headings, tables and links are plain HTML, so
 * Word and Google Docs keep them. The tables have a `border`, and the figures an `align`, for the same reason: styles
 * are lost on the way.
 */

const HEADINGS = {
  // The page title is the only h1: the headings of the document start one level down.
  1: ["h2", "mt-0 mb-3 text-[2rem]"],
  2: ["h3", "mt-9 mb-2 text-[1.5rem]"],
  3: ["h4", "mt-6 mb-2 font-sans text-base font-bold tracking-normal"],
} as const;

const cell = "border border-line px-2.5 py-1.5 align-top";

function Part({ value }: { value: string | number | TextPart }): ReactNode {
  if (typeof value !== "object") {
    return value;
  }
  const { text, href, strong, lang } = value;
  const linked = href ? (
    <a href={href} rel="noopener noreferrer" className="wrap-anywhere">
      {text}
    </a>
  ) : (
    text
  );
  const marked = strong ? <strong>{linked}</strong> : linked;
  return lang ? <span lang={lang}>{marked}</span> : marked;
}

const parts = (values: ReadonlyArray<string | TextPart>) => values.map((value, index) => <Part key={index} value={value} />);

function Block({ block }: { block: ReportBlock }) {
  switch (block.kind) {
    case "heading": {
      const [Tag, className] = HEADINGS[block.level];
      return <Tag className={className}>{block.text}</Tag>;
    }
    case "paragraph":
      return <p className="mt-0 mb-2 max-w-measure wrap-anywhere">{parts(block.parts)}</p>;
    case "list":
      return (
        <ul className="mt-0 mb-3 max-w-measure list-disc pl-6">
          {block.items.map((item, index) => (
            <li key={index} className="mb-1 wrap-anywhere">
              {parts(item)}
            </li>
          ))}
        </ul>
      );
    case "table":
      return (
        <div className="mb-3 overflow-x-auto">
          <table border={1} className="border-collapse text-[0.9375rem]">
            <thead>
              <tr>
                {block.columns.map((column) => (
                  <th
                    key={column.name}
                    scope="col"
                    align={column.numeric ? "right" : "left"}
                    className={`${cell} ${column.numeric ? "text-right" : "text-left"}`}
                  >
                    {column.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, index) => (
                <tr key={index}>
                  {row.map((value, column) => (
                    <td
                      key={column}
                      align={block.columns[column]?.numeric ? "right" : undefined}
                      className={`${cell} ${block.columns[column]?.numeric ? "text-right tabular-nums" : "min-w-24"}`}
                    >
                      <Part value={value} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

export function ReportPreview({ blocks }: { blocks: readonly ReportBlock[] }) {
  return blocks.map((block, index) => <Block key={index} block={block} />);
}
