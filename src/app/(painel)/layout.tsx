import { Suspense, type ReactNode } from "react";
import { Brand } from "@/components/brand";
import { Icon } from "@/components/icons";
import { getSession } from "@/lib/session";
import { PanelNav, PanelNavLinks } from "./nav";

export default function PanelLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <header className="sticky top-0 z-10 border-b border-line bg-black/75 backdrop-blur-md backdrop-saturate-150">
        <div className="wrap flex h-[58px] items-center gap-6">
          <Brand href="/contas" />
          <div className="hidden lg:block">
            <Suspense fallback={<PanelNavLinks pathname={null} />}>
              <PanelNav />
            </Suspense>
          </div>
          <div className="ml-auto">
            <Suspense>
              <SessionChip />
            </Suspense>
          </div>
        </div>
        <div className="wrap pb-2 lg:hidden">
          <Suspense fallback={<PanelNavLinks pathname={null} />}>
            <PanelNav />
          </Suspense>
        </div>
      </header>
      {children}
    </>
  );
}

async function SessionChip() {
  const session = await getSession();
  if (!session) return null;
  return (
    <form action="/api/auth/logout" method="post" className="flex items-center gap-2">
      <span className="hidden font-mono text-xs text-fg-2 sm:inline">@{session.username}</span>
      <button type="submit" className="btn btn-sm" aria-label="Sair do painel">
        <Icon name="logout" />
        <span className="max-sm:sr-only">Sair</span>
      </button>
    </form>
  );
}
