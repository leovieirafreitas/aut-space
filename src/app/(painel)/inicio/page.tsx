import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { Icon, type IconName } from "@/components/icons";
import { currentAccount } from "@/lib/accounts";
import { requireSession } from "@/lib/auth";
import { applyAccountTimeZone } from "@/lib/timezone";
import { formatAgo } from "@/lib/format";
import { loadHome, type ActivityItem, type HomeSummary } from "@/lib/home";
import { getStoredDashboard } from "@/lib/insights";
import { TEMPLATES } from "@/lib/templates";

export const metadata: Metadata = { title: "Início" };

const full = new Intl.NumberFormat("pt-BR");
const EMPTY_HOME: HomeSummary = { dmsThisMonth: 0, contacts: 0, activeFlows: 0, pausedFlows: 0, activity: [] };
const FEATURED = ["link", "follow_gate", "gift_followers", "nudge"];

export default function HomePage() {
  return (
    <Suspense fallback={<Skeleton />}>
      <Content />
    </Suspense>
  );
}

function Skeleton() {
  return (
    <div className="grid gap-5">
      <div className="h-[60px] w-72 animate-pulse rounded-lg bg-panel-2" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="card h-[124px] animate-pulse" />
        ))}
      </div>
      <div className="card h-[200px] animate-pulse" />
    </div>
  );
}

async function Content() {
  const session = await requireSession();
  await applyAccountTimeZone();
  const ig = await currentAccount();
  const [home, week] = ig ? await Promise.all([loadHome(ig), getStoredDashboard(ig.id, 7)]) : [EMPTY_HOME, null];
  const firstName = ig?.name?.split(" ")[0] || session.email.split("@")[0];
  const featured = FEATURED.map((id) => TEMPLATES.find((t) => t.id === id)).filter((t) => t && t.available);

  return (
    <div className="grid gap-7">
      {!ig ? (
        <Banner
          tone="info"
          title="Conecte seu Instagram para começar"
          text="Com a conta conectada, os fluxos passam a responder comentários com direct."
          href="/contas"
          cta="Conectar"
        />
      ) : ig.status === "expired" ? (
        <Banner
          tone="warn"
          title={`O acesso de @${ig.username} venceu`}
          text="Enquanto a conta não for reconectada, ninguém recebe direct por ela."
          href="/contas"
          cta="Reconectar"
        />
      ) : home.activeFlows === 0 ? (
        <Banner
          tone="warn"
          title={home.pausedFlows > 0 ? "Todas as automações estão pausadas" : "Nenhuma automação rodando"}
          text={
            home.pausedFlows > 0
              ? "Ninguém recebe direct agora. Ligue um fluxo para voltar a responder."
              : "Crie o primeiro fluxo a partir de um modelo. Leva cerca de um minuto."
          }
          href={home.pausedFlows > 0 ? "/fluxos" : "/modelos"}
          cta={home.pausedFlows > 0 ? "Ligar um fluxo" : "Criar fluxo"}
        />
      ) : null}

      <header>
        <h1 className="page-title">Olá, {firstName}</h1>
        <p className="page-desc">O que está acontecendo com as suas automações.</p>
      </header>

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Directs enviados" value={home.dmsThisMonth} note="Este mês" icon="send" />
        <Stat label="Contatos" value={home.contacts} note="Pessoas que interagiram" icon="users" href="/contatos" linkLabel="Ver contatos" />
        <Stat label="Seguidores" value={ig?.followersCount ?? null} note={ig ? `@${ig.username}` : "Sem conta conectada"} icon="user" />
        <Stat
          label="Fluxos ativos"
          value={home.activeFlows}
          note={home.activeFlows === 0 ? "Nenhum rodando" : home.activeFlows === 1 ? "1 rodando" : `${home.activeFlows} rodando`}
          icon="bolt"
          href="/fluxos"
          linkLabel="Ver todos"
        />
      </section>

      {week && (
        <section>
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <h2 className="section-title">Últimos 7 dias no Instagram</h2>
            <Link href="/dados" className="text-[13px] text-fg-2 hover:text-fg">
              Ver dados
            </Link>
          </div>
          <div className="card grid grid-cols-2 divide-line sm:grid-cols-4 sm:divide-x">
            <Mini label="Visualizações" value={week.current.views} />
            <Mini label="Contas alcançadas" value={week.current.reach} />
            <Mini label="Interações" value={week.current.totalInteractions} />
            <Mini label="Novos seguidores" value={week.current.follows} />
          </div>
        </section>
      )}

      <section>
        <div className="mb-1 flex items-baseline justify-between gap-3">
          <h2 className="section-title">Comece com um modelo</h2>
          <Link href="/modelos" className="text-[13px] text-fg-2 hover:text-fg">
            Ver todos
          </Link>
        </div>
        <p className="mb-3 text-[13.5px] text-fg-3">Escolha, ajuste e publique. Em cerca de um minuto está rodando.</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {featured.map((t) => (
            <Link
              key={t!.id}
              href={`/fluxos/novo?modelo=${t!.id}`}
              className="card group flex flex-col p-4 no-underline transition-colors hover:border-line-2"
            >
              <span className="grid size-9 place-items-center rounded-lg border border-line bg-panel-2 text-fg-2">
                <Icon name={t!.icon} />
              </span>
              <span className="mt-3 font-medium text-fg">{t!.title}</span>
              <span className="mt-1 flex-1 text-[13px] text-fg-3">{t!.description}</span>
              <span className="mt-3 text-[13px] text-fg-2 group-hover:text-fg">Usar modelo →</span>
            </Link>
          ))}
        </div>
      </section>

      <section>
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <h2 className="section-title">Atividade recente</h2>
          <Link href="/fluxos" className="text-[13px] text-fg-2 hover:text-fg">
            Ver fluxos
          </Link>
        </div>
        <div className="card">
          {home.activity.length === 0 ? (
            <p className="px-5 py-8 text-center text-[13.5px] text-fg-3">
              Quando alguém comentar a palavra-chave, aparece aqui.
            </p>
          ) : (
            <ul>
              {home.activity.map((a, i) => (
                <Activity key={i} item={a} />
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}

function Banner(props: { tone: "warn" | "info"; title: string; text: string; href: string; cta: string }) {
  const color = props.tone === "warn" ? "var(--warn)" : "var(--info)";
  return (
    <div
      className="flex flex-wrap items-center gap-4 rounded-xl border px-5 py-4"
      style={{ borderColor: `color-mix(in srgb, ${color} 35%, transparent)`, background: `color-mix(in srgb, ${color} 7%, transparent)` }}
    >
      <Icon name={props.tone === "warn" ? "alert" : "instagram"} className="size-5 flex-none" style={{ color }} />
      <div className="min-w-[220px] flex-1">
        <p className="font-medium">{props.title}</p>
        <p className="text-[13.5px] text-fg-2">{props.text}</p>
      </div>
      <Link href={props.href} className="btn btn-solid btn-sm">
        {props.cta}
      </Link>
    </div>
  );
}

function Stat(props: {
  label: string;
  value: number | null;
  note: string;
  icon: IconName;
  href?: string;
  linkLabel?: string;
}) {
  return (
    <div className="card flex flex-col p-4">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[13px] text-fg-2">{props.label}</p>
        <span className="grid size-8 place-items-center rounded-lg border border-line bg-panel-2 text-fg-2">
          <Icon name={props.icon} />
        </span>
      </div>
      <p className="mt-2 text-[26px] font-semibold leading-none tabular-nums">{props.value == null ? "—" : full.format(props.value)}</p>
      <p className="mt-2 truncate text-[12.5px] text-fg-3">{props.note}</p>
      {props.href && (
        <Link href={props.href} className="mt-2 text-[12.5px] text-fg-2 hover:text-fg">
          {props.linkLabel} →
        </Link>
      )}
    </div>
  );
}

function Mini({ label, value }: { label: string; value: number }) {
  return (
    <div className="px-4 py-3.5">
      <p className="text-[12.5px] text-fg-3">{label}</p>
      <p className="mt-1 text-[18px] font-semibold tabular-nums">{full.format(value)}</p>
    </div>
  );
}

const ACTIVITY: Record<ActivityItem["kind"], { label: string; icon: IconName; color: string }> = {
  comment: { label: "Comentário recebido", icon: "bubble", color: "var(--fg-2)" },
  dm: { label: "Direct enviado", icon: "send", color: "var(--ok)" },
  gated: { label: "Pediu para seguir", icon: "lock", color: "var(--info)" },
  gate_delivered: { label: "Seguiu e recebeu o link", icon: "check", color: "var(--ok)" },
  followup: { label: "Mensagem seguinte enviada", icon: "send", color: "var(--ok)" },
  failed: { label: "Falha no envio", icon: "alert", color: "var(--err)" },
};

function Activity({ item }: { item: ActivityItem }) {
  const meta = ACTIVITY[item.kind];
  return (
    <li className="flex items-center gap-3 border-b border-line px-5 py-3 last:border-b-0">
      <span className="grid size-8 flex-none place-items-center rounded-full border border-line bg-panel-2" style={{ color: meta.color }}>
        <Icon name={meta.icon} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[13.5px]">
          {meta.label}
          {item.who && <span className="text-fg-2"> · @{item.who}</span>}
        </p>
        {item.flow && (
          <Link href={`/fluxos/${item.flowId}`} className="block truncate text-[12.5px] text-fg-3 hover:text-fg">
            {item.flow}
          </Link>
        )}
      </div>
      <span className="flex-none text-[12.5px] text-fg-3 tabular-nums">{formatAgo(item.agoMs)}</span>
    </li>
  );
}
