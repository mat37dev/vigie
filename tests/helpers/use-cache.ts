import { AsyncLocalStorage } from "node:async_hooks";

/*
 * A stand-in for the `"use cache"` directive, which only the Next.js compiler understands: under Vitest a cached
 * function is a plain one. `remember` wraps the functions of a module so that they behave as compiled: one entry
 * per function and arguments, kept from one request to the next, with the tags and the life the function gave it.
 * Mock `next/cache` with `nextCache`, and the modules of cached functions with `remember(await original())`.
 */

type Life = { stale: number; revalidate: number; expire: number };
export type Entry = { key: string; value: unknown; tags: Set<string>; life?: Life };

const entries = new Map<string, Promise<Entry>>();
const filling = new AsyncLocalStorage<Entry>();

function current(call: string): Entry {
  const entry = filling.getStore();
  if (!entry) throw new Error(`${call} outside of a cached function`);
  return entry;
}

function expire(...tags: string[]): void {
  for (const [key, pending] of entries) {
    void pending.then((entry) => {
      if (tags.some((tag) => entry.tags.has(tag))) entries.delete(key);
    });
  }
}

export const nextCache = {
  cacheTag: (...tags: string[]) => tags.forEach((tag) => current("cacheTag").tags.add(tag)),
  cacheLife: (life: Life) => void (current("cacheLife").life = life),
  updateTag: (tag: string) => expire(tag),
  revalidateTag: (tag: string) => expire(tag),
  revalidatePath: () => undefined,
};

async function call(key: string, load: () => Promise<unknown>): Promise<unknown> {
  const outer = filling.getStore();
  let pending = entries.get(key);
  if (!pending) {
    const entry: Entry = { key, value: undefined, tags: new Set() };
    pending = filling.run(entry, async () => {
      // What is not data (a function, a class instance) does not fit in the cache: this throws on it.
      entry.value = structuredClone(await load());
      return entry;
    });
    entries.set(key, pending);
  }
  const entry = await pending;
  // As with the real one, what a cached function calls passes its tags on.
  if (outer) entry.tags.forEach((tag) => outer.tags.add(tag));
  return structuredClone(entry.value);
}

/** The module with each of its functions remembering its results. */
export function remember<T extends object>(module: T): T {
  return Object.fromEntries(
    Object.entries(module).map(([name, value]) => [
      name,
      typeof value === "function"
        ? (...args: unknown[]) => call(`${name}(${JSON.stringify(args)})`, () => value(...args))
        : value,
    ]),
  ) as T;
}

/** What the cache holds now. */
export async function cacheEntries(): Promise<Entry[]> {
  return Promise.all(entries.values());
}

export function emptyCache(): void {
  entries.clear();
}
