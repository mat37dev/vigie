import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PublicNotFound } from "@/components/not-found-pages";

/**
 * Every address under a language that no other page answers. The metadata give the response its 404 and its
 * `noindex`, while the page itself is rendered as usual: thrown from the page, `notFound` would send an empty
 * document that only a script fills.
 */
export async function generateMetadata(): Promise<Metadata> {
  notFound();
}

export default function UnknownPage() {
  return <PublicNotFound />;
}
