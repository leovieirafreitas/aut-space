"use client";

import { Suspense, use, useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Brand } from "@/components/brand";
import { Icon, type IconName } from "@/components/icons";
import { chooseAccountAction } from "./account-action";

type SidebarAccount = { id: string; username: string; pictureUrl: string | null; expired: boolean };
export type SidebarProfile = {
  email: string;
  isAdmin: boolean;
  accounts: SidebarAccount[];
  /** A conta aberta: é dela tudo o que as telas mostram. */
  currentId: string | null;
  maxAccounts: number;
} | null;

type NavItem = { label: string; href: string; icon: IconName; hint?: string; adminOnly?: boolean };
type NavGroup = { title: string; items: NavItem[] };

export const NAV: NavGroup[] = [
  {
    title: "Análises",
    items: [
      { label: "Início", href: "/inicio", icon: "home", hint: "Resumo de hoje" },
      { label: "Dados", href: "/dados", icon: "chart", hint: "Alcance e interações" },
    ],
  },
  {
    title: "Automação",
    items: [
      { label: "Modelos", href: "/modelos", icon: "grid", hint: "Comece em 1 minuto" },
      { label: "Posts e Reels", href: "/fluxos", icon: "reel", hint: "Comentário → direct" },
      { label: "Contatos", href: "/contatos", icon: "users" },
    ],
  },
  { title: "Publicação", items: [{ label: "Agenda", href: "/agenda", icon: "cal", hint: "Posts agendados" }] },
  {
    title: "Conta",
    items: [
      { label: "Contas", href: "/contas", icon: "instagram" },
      { label: "Integrações", href: "/integracoes", icon: "layers", hint: "Claude via MCP", adminOnly: true },
    ],
  },
];

export type SidebarStorage = { usedBytes: number; limitBytes: number } | null;

const size = (bytes: number) =>
  bytes >= 1024 ** 3
    ? `${(bytes / 1024 ** 3).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} GB`
    : `${Math.round(bytes / 1024 ** 2).toLocaleString("pt-BR")} MB`;

/** Espaço usado pelos arquivos de posts que ainda vão sair, contra o limite do plano. */
function StorageMeter({ pending }: { pending: Promise<SidebarStorage> }) {
  const storage = use(pending);
  if (!storage) return null;
  const pct = Math.min(100, (storage.usedBytes / storage.limitBytes) * 100);
  const color = pct >= 90 ? "var(--err)" : pct >= 70 ? "var(--warn)" : "var(--info)";
  return (
    <div className="px-1.5 pb-3">
      <div className="mb-1.5 flex items-baseline justify-between text-[12px]">
        <span className="text-fg-2">Armazenamento</span>
        <span className="tabular-nums text-fg-3">
          {size(storage.usedBytes)} de {size(storage.limitBytes)}
        </span>
      </div>
      <div
        className="h-1.5 overflow-hidden rounded-full bg-panel-2"
        role="progressbar"
        aria-label="Armazenamento usado"
        aria-valuenow={Math.round(pct)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div className="h-full rounded-full" style={{ width: `${Math.max(pct, storage.usedBytes > 0 ? 2 : 0)}%`, background: color }} />
      </div>
    </div>
  );
}

export function Sidebar({ profile, storage }: { profile: SidebarProfile; storage: Promise<SidebarStorage> | null }) {
  const pathname = usePathname();
  const current = profile?.accounts.find((a) => a.id === profile.currentId) ?? null;
  // A gaveta do celular fica aberta só na página em que foi aberta: trocar de página fecha.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const setOpen = (value: boolean) => setOpenOn(value ? pathname : null);

  return (
    <>
      {/* Celular: barra de cima com o botão do menu */}
      <div className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-line bg-sidebar/95 px-4 backdrop-blur lg:hidden">
        <Brand href="/inicio" />
        <button type="button" onClick={() => setOpen(true)} className="btn btn-ghost btn-sm" aria-label="Abrir menu">
          {current && <span className="max-w-[40vw] truncate text-[13px] text-fg-2">@{current.username}</span>}
          <Icon name="menu" className="size-5" />
        </button>
      </div>

      {open && (
        <button
          type="button"
          aria-label="Fechar menu"
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-40 bg-black/60 lg:hidden"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-[256px] flex-col border-r border-line bg-sidebar transition-transform lg:sticky lg:top-0 lg:z-auto lg:h-dvh lg:translate-x-0 ${
          open ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex h-14 items-center justify-between px-4">
          <Brand href="/inicio" />
          <button type="button" onClick={() => setOpen(false)} className="btn btn-ghost btn-sm lg:hidden" aria-label="Fechar menu">
            <Icon name="x" />
          </button>
        </div>

        <nav aria-label="Painel" className="flex-1 overflow-y-auto px-3 pt-2 pb-4">
          {NAV.map((group) => (
            <div key={group.title} className="mt-4 first:mt-1">
              <p className="px-2.5 pb-1.5 text-[11.5px] font-medium text-fg-3">{group.title}</p>
              <ul className="grid gap-0.5">
                {group.items.filter((item) => !item.adminOnly || profile?.isAdmin).map((item) => {
                  const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={active ? "page" : undefined}
                        className={`flex items-center gap-2.5 rounded-lg px-2.5 py-2 no-underline transition-colors ${
                          active ? "bg-white/[0.07] text-fg" : "text-fg-2 hover:bg-white/[0.04] hover:text-fg"
                        }`}
                      >
                        <Icon name={item.icon} className={`size-[18px] ${active ? "text-fg" : "text-fg-3"}`} />
                        <span className="min-w-0">
                          <span className="block text-[13.5px] leading-tight font-medium">{item.label}</span>
                          {item.hint && <span className="block truncate text-[11.5px] leading-tight text-fg-3">{item.hint}</span>}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="border-t border-line p-3">
          {storage && (
            <Suspense fallback={<div className="h-[36px]" />}>
              <StorageMeter pending={storage} />
            </Suspense>
          )}
          {profile ? (
            <div className="flex items-center gap-1">
              {/* Trocar de conta ou de página fecha a lista. */}
              <AccountSwitcher key={`${pathname} ${profile.currentId}`} profile={profile} current={current} pathname={pathname} />
              <form action="/api/auth/logout" method="post">
                <button type="submit" className="btn btn-ghost btn-sm" title="Sair" aria-label="Sair">
                  <Icon name="logout" />
                  <span className="sr-only">Sair</span>
                </button>
              </form>
            </div>
          ) : (
            <div className="h-11" />
          )}
        </div>
      </aside>
    </>
  );
}

/** A conta aberta e, ao tocar nela, as outras contas conectadas. */
function AccountSwitcher({
  profile,
  current,
  pathname,
}: {
  profile: NonNullable<SidebarProfile>;
  current: SidebarAccount | null;
  pathname: string;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const { accounts, maxAccounts } = profile;

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={box} className="relative min-w-0 flex-1">
      {open && (
        <div className="absolute bottom-full left-0 z-10 mb-2 w-[232px] rounded-xl border border-line-2 bg-panel p-1.5 shadow-2xl">
          <p className="flex justify-between px-2 pt-1 pb-1.5 text-[11.5px] text-fg-3">
            <span>Contas do Instagram</span>
            <span className="tabular-nums">
              {accounts.length} de {maxAccounts}
            </span>
          </p>
          <ul className="grid gap-0.5">
            {accounts.map((account) => (
              <li key={account.id}>
                <form action={chooseAccountAction}>
                  <input type="hidden" name="conta" value={account.id} />
                  <input type="hidden" name="de" value={pathname} />
                  <AccountOption account={account} active={account.id === current?.id} />
                </form>
              </li>
            ))}
          </ul>
          <div className="mt-1.5 border-t border-line pt-1.5">
            {accounts.length < maxAccounts && (
              <a
                href="/api/auth/instagram"
                className="flex items-center gap-2.5 rounded-lg px-2 py-2 text-[13px] text-fg-2 no-underline hover:bg-white/[0.04] hover:text-fg"
              >
                <Icon name="plus" className="size-4" />
                {accounts.length === 0 ? "Conectar Instagram" : "Conectar outra conta"}
              </a>
            )}
            <Link
              href="/contas"
              className="flex items-center gap-2.5 rounded-lg px-2 py-2 text-[13px] text-fg-2 no-underline hover:bg-white/[0.04] hover:text-fg"
            >
              <Icon name="instagram" className="size-4" />
              Ver as contas
            </Link>
          </div>
        </div>
      )}
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label={current ? `Conta aberta: @${current.username}. Trocar de conta` : "Contas do Instagram"}
        className="flex w-full items-center gap-2.5 rounded-lg px-1.5 py-1.5 text-left hover:bg-white/[0.04]"
      >
        <Avatar name={current?.username ?? profile.email} pictureUrl={current?.pictureUrl ?? null} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium">{current ? `@${current.username}` : "Instagram não conectado"}</span>
          <span className="block truncate text-[11.5px] text-fg-3">{profile.email}</span>
        </span>
        <Icon name="swap" className="size-4 flex-none text-fg-3" />
      </button>
    </div>
  );
}

function AccountOption({ account, active }: { account: SidebarAccount; active: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      aria-current={active ? "true" : undefined}
      className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors ${
        active ? "bg-white/[0.07]" : "hover:bg-white/[0.04]"
      } ${pending ? "animate-pulse" : ""}`}
    >
      <Avatar name={account.username} pictureUrl={account.pictureUrl} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium">@{account.username}</span>
        {account.expired && <span className="block truncate text-[11.5px] text-warn">Precisa reconectar</span>}
      </span>
      {active && <Icon name="check" className="size-4 flex-none text-ok" />}
    </button>
  );
}

function Avatar({ name, pictureUrl }: { name: string; pictureUrl: string | null }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className="grid size-9 flex-none place-items-center overflow-hidden rounded-full border border-line-2 bg-panel-2 text-[11px] font-semibold">
      {pictureUrl && !broken ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={pictureUrl} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="size-full object-cover" />
      ) : (
        name.slice(0, 2).toUpperCase()
      )}
    </span>
  );
}

/** Versão estática enquanto o caminho e o perfil carregam. */
export function SidebarSkeleton() {
  return (
    <aside className="hidden h-dvh w-[256px] flex-none border-r border-line bg-sidebar lg:sticky lg:top-0 lg:block">
      <div className="flex h-14 items-center px-4">
        <Brand href="/inicio" />
      </div>
    </aside>
  );
}
