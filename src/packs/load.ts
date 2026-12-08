import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import type { z } from "zod";
import { type Pack, PackError, packConfigSchema, sourcesFileSchema } from "./schema";

function formatPath(segments: readonly PropertyKey[]): string {
  return segments.reduce<string>((acc, segment) => {
    if (typeof segment === "number") return `${acc}[${segment}]`;
    const key = String(segment);
    return acc === "" ? key : `${acc}.${key}`;
  }, "");
}

function describeIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const field =
        issue.code === "unrecognized_keys"
          ? formatPath([...issue.path, ...issue.keys])
          : formatPath(issue.path);
      const reason = issue.code === "unrecognized_keys" ? "unknown field" : issue.message;
      return field === "" ? reason : `${field}: ${reason}`;
    })
    .join("; ");
}

async function readYaml(packsDir: string, file: string): Promise<unknown> {
  let content: string;
  try {
    content = await readFile(path.join(packsDir, file), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new PackError(file, "file is missing");
    }
    throw error;
  }
  try {
    return parse(content);
  } catch (error) {
    throw new PackError(file, `invalid YAML: ${(error as Error).message}`);
  }
}

async function readValidated<T extends z.ZodType>(
  packsDir: string,
  file: string,
  schema: T,
): Promise<z.output<T>> {
  const result = schema.safeParse(await readYaml(packsDir, file));
  if (!result.success) throw new PackError(file, describeIssues(result.error));
  return result.data;
}

async function loadPack(packsDir: string, folder: string): Promise<Pack> {
  const configFile = `${folder}/pack.yml`;
  const sourcesFile = `${folder}/sources.yml`;

  const config = await readValidated(packsDir, configFile, packConfigSchema);
  if (config.id !== folder) {
    throw new PackError(configFile, `id: "${config.id}" must equal the folder name "${folder}"`);
  }
  const { sources } = await readValidated(packsDir, sourcesFile, sourcesFileSchema);
  return { config, sources };
}

/** Loads every pack folder under `dir`, sorted by id. Plain files in `dir` are ignored. */
export async function loadPacks(dir: string): Promise<Pack[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const folders = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  const packs: Pack[] = [];
  for (const folder of folders) {
    packs.push(await loadPack(dir, folder));
  }
  return packs;
}
