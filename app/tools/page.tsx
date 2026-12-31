import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

const legacyTabs: Record<string, string> = {
  rt: "/tools/rt",
  calc: "/tools/calc",
  guide: "/tools/guide",
  guides: "/tools/guides",
};

export default async function ToolsPage({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
  const { tab } = await searchParams;
  const key = Array.isArray(tab) ? tab[0] : tab;
  redirect((key && legacyTabs[key]) || "/tools/rt");
}
