import { Suspense, type ReactNode } from "react";
import { currentAccount, listAccounts, MAX_ACCOUNTS } from "@/lib/accounts";
import { getStorageUsage } from "@/lib/agenda";
import { getSession } from "@/lib/session";
import { TimezoneSync } from "./timezone-sync";
import { Sidebar, SidebarSkeleton } from "./sidebar";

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

/** Menu lateral com a conta do Instagram aberta, a troca de conta e o e-mail de quem entrou. */
async function SidebarWithProfile() {
  const session = await getSession();
  if (!session) return <Sidebar profile={null} storage={null} />;
  const [accounts, current] = await Promise.all([listAccounts(), currentAccount()]);
  return (
    <>
      <Sidebar
        profile={{
          email: session.email,
          isAdmin: session.owner === "admin",
          currentId: current?.id ?? null,
          maxAccounts: MAX_ACCOUNTS,
          accounts: accounts.map((a) => ({
            id: a.id,
            username: a.username,
            pictureUrl: a.profilePictureUrl,
            expired: a.status === "expired",
          })),
        }}
        // Sem esperar: o menu aparece na hora e a medida entra quando ficar pronta.
        storage={getStorageUsage().catch(() => null)}
      />
      {current && <TimezoneSync saved={current.timezone} />}
    </>
  );
}
