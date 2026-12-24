import { PlayerDesk } from "@/components/sport/PlayerDesk";

export const dynamic = "force-dynamic";

export default async function SportPlayerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PlayerDesk playerId={decodeURIComponent(id)} />;
}
