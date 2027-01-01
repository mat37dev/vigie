/*
 * The version of a document, as its form shows it. The browser computes it for the text a form starts from, and the
 * server for what it holds: both must go through the same functions, or a save would look like an overwrite.
 */

type DraftValue = string | string[] | boolean | null;

/** The fields of a form, as text, a box as a flag; a field the form does not send is null. */
export type DraftValues = Record<string, DraftValue>;

/** A text as the server keeps it: `\n` line ends, no outer spaces. Two texts that differ only there are the same. */
export function plainText(text: string): string {
  return text.replace(/\r\n?/g, "\n").trim();
}

function plain(value: DraftValue): DraftValue {
  return typeof value === "string" ? plainText(value) : value;
}

export function fingerprint(values: DraftValues): string {
  return JSON.stringify(
    Object.keys(values)
      .sort()
      .map((name) => [name, plain(values[name])]),
  );
}

/** A short mark of what the server holds, which changes with each save that changes something. */
export function versionOf(values: DraftValues, published: boolean): string {
  const text = `${published}${fingerprint(values)}`;
  // FNV-1a, with the length: enough to tell two versions of one document apart.
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  }
  return `${text.length.toString(36)}-${(hash >>> 0).toString(36)}`;
}
