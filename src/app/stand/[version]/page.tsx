import { notFound } from "next/navigation";
import { DemoStandClient } from "@/components/DemoStandClient";
import type { StandVersion } from "@/lib/public-contract";

export default async function StandPage({
  params,
}: {
  params: Promise<{ version: string }>;
}) {
  const { version } = await params;
  if (version !== "original" && version !== "fixed") {
    notFound();
  }
  const typed: StandVersion = version;
  return <DemoStandClient version={typed} />;
}
