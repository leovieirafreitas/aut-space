import { Suspense, type ReactNode } from "react";
import { getSession } from "@/lib/session";
import { getStorageUsage } from "@/lib/agenda";
import { db } from "@/lib/db";
import { TimezoneSync } from "./timezone-sync";
import { Sidebar, SidebarSkeleton, type SidebarProfile } from "./sidebar";

export default function PanelLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col lg:flex-row">
      <Suspense fallback={<SidebarSkeleton />}>
        <SidebarWithProfile />
      </Suspense>
      <main className="min-w-0 flex-1">
        <div className="mx-auto w-full max-w-[1120px] px-4 py-8 md:px-8 md:py-10">{children}</div>
      </main>
    </div>
  );
}

/** Menu lateral com a foto e o @ da conta do Instagram conectada (e o e-mail de quem entrou). */
async function SidebarWithProfile() {
  const session = await getSession();
  let profile: SidebarProfile = null;
  let timezone: string | null = null;
  if (session) {
    const { data } = await db()
      .from("accounts")
      .select("username, profile_picture_url, timezone")
      .eq("owner", session.owner)
      .neq("status", "expired")
      .order("connected_at", { ascending: true })
      .limit(1)
      .maybeSingle<{ username: string; profile_picture_url: string | null; timezone: string | null }>();
    timezone = data?.timezone ?? null;
    profile = { email: session.email, username: data?.username ?? null, pictureUrl: data?.profile_picture_url ?? null, isAdmin: session.owner === "admin" };
  }
  // Espaço usado pelos arquivos guardados (vídeos e fotos de posts que ainda vão sair).
  const storage = session ? await getStorageUsage().catch(() => null) : null;
  return (
    <>
      <Sidebar profile={profile} storage={storage} />
      {timezone && <TimezoneSync saved={timezone} />}
    </>
  );
}
