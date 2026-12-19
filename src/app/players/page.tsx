"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { PageHeader } from "@/components/shared/page-header";
import { BranchSelect } from "@/components/shared/branch-select";
import { PlayerManager } from "@/components/open-play/player-manager";
import { MembersTab } from "@/components/players/members-tab";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  getDemoPlayers,
  setDemoPlayers,
  subscribeDemoPlayers,
} from "@/lib/demo-players";
import { useAuthStore } from "@/store";
import type { OpenPlayPlayer } from "@/types";

type PlayersTabKey = "players" | "members";

function parseTab(value: string | null): PlayersTabKey {
  return value === "members" ? "members" : "players";
}

export default function PlayersPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[40vh] items-center justify-center text-muted-foreground">
          Loading…
        </div>
      }
    >
      <PlayersPageContent />
    </Suspense>
  );
}

function PlayersPageContent() {
  const { branch, isDemoMode } = useAuthStore();
  const router = useRouter();
  const searchParams = useSearchParams();
  const tab = parseTab(searchParams.get("tab"));

  const [demoPlayers, setDemoPlayersState] = useState<OpenPlayPlayer[]>(() =>
    isDemoMode ? getDemoPlayers() : []
  );

  useEffect(() => {
    if (!isDemoMode) return;
    setDemoPlayersState(getDemoPlayers());
    return subscribeDemoPlayers(() => {
      setDemoPlayersState(getDemoPlayers());
    });
  }, [isDemoMode]);

  const onDemoPlayersChange = useCallback((next: OpenPlayPlayer[]) => {
    setDemoPlayers(next);
    setDemoPlayersState(next);
  }, []);

  const setTab = (next: PlayersTabKey) => {
    const params = new URLSearchParams(searchParams.toString());
    if (next === "players") {
      params.delete("tab");
    } else {
      params.set("tab", next);
    }
    const qs = params.toString();
    router.replace(qs ? `/players?${qs}` : "/players", { scroll: false });
  };

  return (
    <DashboardShell>
      <PageHeader
        title="Players"
        description="Walk-in player directory and branch members with memberships."
        actions={<BranchSelect />}
      />

      <Tabs
        value={tab}
        onValueChange={(v) => setTab(parseTab(v))}
        className="mt-2"
      >
        <TabsList>
          <TabsTrigger value="players">Players</TabsTrigger>
          <TabsTrigger value="members">Members</TabsTrigger>
        </TabsList>

        <TabsContent value="players" className="mt-4">
          <PlayerManager
            variant="directory"
            branchId={branch?.id}
            isDemoMode={isDemoMode}
            demoPlayers={demoPlayers}
            onDemoPlayersChange={onDemoPlayersChange}
          />
        </TabsContent>

        <TabsContent value="members" className="mt-4">
          <MembersTab branchId={branch?.id} isDemoMode={isDemoMode} />
        </TabsContent>
      </Tabs>
    </DashboardShell>
  );
}