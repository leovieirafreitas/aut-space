import Link from "next/link";
import type { ReactNode } from "react";
import { Brand } from "./brand";
import { LEGAL } from "@/lib/legal";

export const LEGAL_LINKS = [
  { href: "/privacidade", label: "Privacidade" },
  { href: "/termos", label: "Termos" },
  { href: "/exclusao-de-dados", label: "Exclusão de dados" },
] as const;

export function LegalFooterLinks() {
  return (
    <nav aria-label="Documentos legais" className="flex flex-wrap gap-x-5 gap-y-1">
      {LEGAL_LINKS.map((link) => (
        <Link key={link.href} href={link.href} className="no-underline hover:text-fg">
          {link.label}
        </Link>
      ))}
    </nav>
  );
}

export function LegalPage({ eyebrow, title, children }: { eyebrow: string; title: ReactNode; children: ReactNode }) {
  return (
    <>
      <header className="border-b border-line">
        <div className="wrap flex h-[58px] items-center gap-6">
          <Brand />
        </div>
      </header>

      <main className="wrap flex-1 py-12 md:py-16">
        <p className="eyebrow">{eyebrow}</p>
        <h1 className="grad mt-3 text-[clamp(40px,5.4vw,60px)] leading-none tracking-[-0.012em]">{title}</h1>
        <p className="mt-4 font-mono text-xs text-fg-3">Atualizado em {LEGAL.updatedAt}</p>
        <article className="legal mt-10 max-w-[68ch]">{children}</article>
      </main>

      <footer className="border-t border-line">
        <div className="wrap flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-6 text-[13px] text-fg-3">
          <span>{LEGAL.product}</span>
          <LegalFooterLinks />
        </div>
      </footer>
    </>
  );
}
