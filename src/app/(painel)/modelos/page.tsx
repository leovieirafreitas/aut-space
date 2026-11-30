import { Suspense } from "react";
import type { Metadata } from "next";
import { requireSession } from "@/lib/auth";
import Link from "next/link";
import { Icon } from "@/components/icons";
import { PageHeader } from "@/components/page-header";
import { TEMPLATES, type Template, type TemplateGoal, type TemplateTrigger } from "@/lib/templates";

export const metadata: Metadata = { title: "Modelos" };

const GOALS: TemplateGoal[] = ["Gerar tráfego", "Ganhar seguidores", "Montar sua lista", "Engajar o público"];
const TRIGGERS: TemplateTrigger[] = ["Comentário", "Direct", "Story"];

export default function TemplatesPage(props: PageProps<"/modelos">) {
  return (
    <Suspense fallback={<div className="card h-[420px] animate-pulse" />}>
      <Templates searchParams={props.searchParams} />
    </Suspense>
  );
}

async function Templates({ searchParams }: { searchParams: PageProps<"/modelos">["searchParams"] }) {
  await requireSession();
  const { objetivo, gatilho } = await searchParams;
  const goal = GOALS.find((g) => g === objetivo);
  const trigger = TRIGGERS.find((t) => t === gatilho);

  const visible = TEMPLATES.filter((t) => !t.hidden)
    .filter((t) => !goal || t.goal === goal)
    .filter((t) => !trigger || t.trigger === trigger);
  const ready = visible.filter((t) => t.available);
  const soon = visible.filter((t) => !t.available);

  return (
    <>
      <PageHeader
        title="Modelos"
        description="Escolha um modelo, ajuste o texto e ative. Em segundos o fluxo está rodando."
        actions={
          <Link href="/fluxos/novo?modelo=custom" className="btn">
            <Icon name="plus" />
            Começar do zero
          </Link>
        }
      />

      <div className="grid gap-8 lg:grid-cols-[200px_minmax(0,1fr)]">
        <nav aria-label="Filtrar modelos" className="flex flex-wrap gap-1.5 lg:flex-col lg:gap-0.5">
          <FilterLink href="/modelos" active={!goal && !trigger}>
            Todos os modelos
          </FilterLink>
          <p className="mt-3 mb-1 hidden px-2.5 text-[11.5px] font-medium text-fg-3 lg:block">Por objetivo</p>
          {GOALS.map((g) => (
            <FilterLink key={g} href={`/modelos?objetivo=${encodeURIComponent(g)}`} active={goal === g}>
              {g}
            </FilterLink>
          ))}
          <p className="mt-3 mb-1 hidden px-2.5 text-[11.5px] font-medium text-fg-3 lg:block">Por gatilho</p>
          {TRIGGERS.map((t) => (
            <FilterLink key={t} href={`/modelos?gatilho=${encodeURIComponent(t)}`} active={trigger === t}>
              {t}
            </FilterLink>
          ))}
        </nav>

        <div>
          {ready.length > 0 && (
            <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {ready.map((t) => (
                <li key={t.id}>
                  <TemplateCard template={t} />
                </li>
              ))}
            </ul>
          )}
          {soon.length > 0 && (
            <>
              <h2 className="section-title mt-10 mb-3">Em breve</h2>
              <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {soon.map((t) => (
                  <li key={t.id}>
                    <TemplateCard template={t} />
                  </li>
                ))}
              </ul>
            </>
          )}
          {visible.length === 0 && <p className="text-fg-3">Nenhum modelo nesse filtro.</p>}
        </div>
      </div>
    </>
  );
}

function FilterLink({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className={`rounded-lg px-2.5 py-1.5 text-[13.5px] no-underline ${
        active ? "bg-white/[0.07] font-medium text-fg" : "text-fg-2 hover:bg-white/[0.04] hover:text-fg"
      }`}
    >
      {children}
    </Link>
  );
}

function TemplateCard({ template: t }: { template: Template }) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <span className="grid size-9 place-items-center rounded-lg border border-line bg-panel-2">
          <Icon name={t.icon} className="size-[18px]" />
        </span>
        <div className="flex flex-wrap justify-end gap-1.5">
          {t.popular && t.available && <span className="status status-warn">Popular</span>}
          {!t.available && <span className="tag">Em breve</span>}
        </div>
      </div>
      <h3 className="mt-4 text-[15px]">{t.title}</h3>
      <p className="mt-1 flex-1 text-[13.5px] text-fg-2">{t.description}</p>
      <p className="mt-4 text-[12.5px] text-fg-3">
        {t.trigger} · {t.goal}
      </p>
    </>
  );
  if (!t.available) {
    return <div className="card flex h-full flex-col p-5 opacity-55">{body}</div>;
  }
  return (
    <Link
      href={`/fluxos/novo?modelo=${t.id}`}
      className="card flex h-full flex-col p-5 no-underline transition-colors hover:border-line-2 hover:bg-panel-2"
    >
      {body}
      <span className="mt-4 inline-flex items-center gap-1.5 text-[13px] font-medium text-fg">
        Usar modelo <Icon name="arrow" className="size-3.5" />
      </span>
    </Link>
  );
}
