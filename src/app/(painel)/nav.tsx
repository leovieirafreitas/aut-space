"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon, type IconName } from "@/components/icons";

type Item = { label: string; icon: IconName; href?: string; phase?: string };

const ITEMS: Item[] = [
  { label: "Contas", icon: "instagram", href: "/contas" },
  { label: "Gatilhos", icon: "bolt", href: "/gatilhos" },
  { label: "Contatos", icon: "user", href: "/contatos" },
  { label: "Agenda", icon: "cal", phase: "Fase 2" },
  { label: "Dados", icon: "chart", phase: "Fase 3" },
];

/** Menu com o item da página atual em destaque. Fica dentro de <Suspense> no layout. */
export function PanelNav() {
  return <PanelNavLinks pathname={usePathname()} />;
}

/** O mesmo menu sem saber a página atual: aparece enquanto o caminho carrega. */
export function PanelNavLinks({ pathname }: { pathname: string | null }) {
  return (
    <nav aria-label="Painel" className="-mx-1 flex gap-1 overflow-x-auto px-1">
      {ITEMS.map((item) => {
        const base =
          "inline-flex h-9 flex-none items-center gap-2 rounded-lg px-3 text-[13px] font-medium whitespace-nowrap";
        if (!item.href) {
          return (
            <span key={item.label} className={`${base} cursor-default text-fg-3`} title={`Chega na ${item.phase}`}>
              <Icon name={item.icon} />
              {item.label}
              <span className="font-mono text-[10px] text-fg-3/80">{item.phase}</span>
            </span>
          );
        }
        const active = pathname !== null && (pathname === item.href || pathname.startsWith(`${item.href}/`));
        return (
          <Link
            key={item.label}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`${base} ${active ? "bg-white/8 text-fg" : "text-fg-2 hover:bg-white/5 hover:text-fg"}`}
          >
            <Icon name={item.icon} />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
