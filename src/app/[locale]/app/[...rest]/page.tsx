import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MemberNotFound } from "@/components/not-found-pages";

/** Every address of the member area that no other page answers; see the public one for how it gets its 404. */
export async function generateMetadata(): Promise<Metadata> {
  notFound();
}

export default function UnknownMemberPage() {
  return <MemberNotFound />;
}
