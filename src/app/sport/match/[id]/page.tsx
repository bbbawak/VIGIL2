import { MatchDesk } from "@/components/sport/MatchDesk";

export const dynamic = "force-dynamic";

export default async function SportMatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <MatchDesk matchId={decodeURIComponent(id)} />;
}
