import { Suspense } from "react";
import { after } from "next/server";
import Link from "next/link";
import type { Metadata } from "next";
import { Icon } from "@/components/icons";
import { MediaThumb } from "@/components/media-thumb";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { currentAccount } from "@/lib/accounts";
import { requireSession } from "@/lib/auth";
import { applyAccountTimeZone } from "@/lib/timezone";
import { formatDateTime } from "@/lib/format";
import { getStoredDashboard, refreshDashboards, type AccountTotals, type Period, type PostStats } from "@/lib/insights";
import { DailyBars } from "./charts";
import { RefreshButton } from "./refresh-button";

/** Dados guardados há mais que isso são atualizados sozinhos, depois de mostrar a tela. */
const STALE_MS = 6 * 60 * 60 * 1000;

export const metadata: Metadata = { title: "Dados" };

const full = new Intl.NumberFormat("pt-BR");
const n = (v: number | null) => (v == null ? "—" : full.format(v));

const SORTS = {
  interacoes: ["Interações", (p: PostStats) => p.interactions],
  alcance: ["Alcance", (p: PostStats) => p.reach],
  views: ["Visualizações", (p: PostStats) => p.views],
  curtidas: ["Curtidas", (p: PostStats) => p.likes],
  comentarios: ["Comentários", (p: PostStats) => p.comments],
  compart: ["Compart.", (p: PostStats) => p.shares],
  salvos: ["Salvos", (p: PostStats) => p.saved],
  recentes: ["Data", (p: PostStats) => (p.timestamp ? new Date(p.timestamp).getTime() : 0)],
} as const;
type SortKey = keyof typeof SORTS;

export default function DataPage(props: PageProps<"/dados">) {
  return (
    <>
      <PageHeader title="Dados" description="Alcance, visualizações, interações e seguidores da conta, de cada post e das automações." />
      <Suspense fallback={<Skeleton />}>
        <Content searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}

function Skeleton() {
  return (
    <div className="grid gap-4">
      <div className="h-9 w-48 animate-pulse rounded-lg bg-panel-2" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="card h-[92px] animate-pulse" />
        ))}
      </div>
      <div className="card h-[260px] animate-pulse" />
      <div className="card h-[360px] animate-pulse" />
    </div>
  );
}

async function Content({ searchParams }: { searchParams: PageProps<"/dados">["searchParams"] }) {
  await requireSession();
  await applyAccountTimeZone();
  const params = await searchParams;
  const period: Period = params.dias === "30" ? 30 : 7;
  const sort: SortKey = typeof params.ordem === "string" && params.ordem in SORTS ? (params.ordem as SortKey) : "interacoes";
  const account = await currentAccount();
  const data = account && (await getStoredDashboard(account.id, period));

  if (!data) {
    return (
      <div className="card grid place-items-center gap-2 px-6 py-14 text-center">
        <Icon name="chart" className="size-7 text-fg-3" />
        <p className="font-medium">{account ? `Os dados de @${account.username} ainda não foram buscados` : "Nenhum Instagram conectado"}</p>
        <p className="max-w-[46ch] text-[13.5px] text-fg-3">
          A primeira busca na Meta leva alguns segundos. Depois disso a tela abre na hora e se atualiza sozinha.
        </p>
        <div className="mt-2">
          {account ? (
            <RefreshButton label="Buscar dados agora" />
          ) : (
            <Link href="/contas" className="btn btn-solid">
              Conectar
            </Link>
          )}
        </div>
      </div>
    );
  }

  const age = data.ageMs;
  if (age > STALE_MS && account.status !== "expired") {
    after(async () => {
      try {
        await refreshDashboards({ accountId: account.id });
      } catch (err) {
        console.error("[dados] atualização automática:", err instanceof Error ? err.message : err);
      }
    });
  }

  const { current: c, previous: p } = data;
  const netFollows = c.follows - c.unfollows;
  const sortFn = SORTS[sort][1];
  const posts = [...data.posts].sort((a, b) => (sortFn(b) ?? -1) - (sortFn(a) ?? -1));
  const hrefWith = (next: Record<string, string>) => {
    const q = new URLSearchParams({ dias: String(period), ordem: sort, ...next });
    return `/dados?${q}`;
  };

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex gap-1 border-b border-line">
          <PeriodTab href={hrefWith({ dias: "7" })} active={period === 7} label="Últimos 7 dias" />
          <PeriodTab href={hrefWith({ dias: "30" })} active={period === 30} label="Últimos 30 dias" />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-[12.5px] text-fg-3">
            @{data.username} · atualizado {sinceLabel(age)} · comparado com os {period} dias anteriores
          </p>
          <RefreshButton />
        </div>
      </div>

      {data.errors.length > 0 && (
        <Notice tone="warn" icon="alert">
          Parte dos números não veio da Meta agora: {data.errors.join(" · ")}
        </Notice>
      )}

      {/* Visão geral */}
      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="Visualizações" value={c.views} prev={p?.views} />
        <Kpi label="Contas alcançadas" value={c.reach} prev={p?.reach} />
        <Kpi label="Contas com engajamento" value={c.accountsEngaged} prev={p?.accountsEngaged} />
        <Kpi label="Interações" value={c.totalInteractions} prev={p?.totalInteractions} />
        <Kpi
          label="Seguidores"
          value={data.followers ?? 0}
          note={`${netFollows >= 0 ? "+" : ""}${full.format(netFollows)} no período (${full.format(c.follows)} novos, ${full.format(c.unfollows)} saíram)`}
        />
        <Kpi label="Novos seguidores" value={c.follows} prev={p?.follows} />
        <Kpi label="Visitas ao perfil" value={c.profileViews} prev={p?.profileViews} />
        <Kpi label="Cliques no link da bio" value={c.websiteClicks} prev={p?.websiteClicks} />
      </section>

      {/* Interações */}
      <section className="card p-5">
        <h2 className="section-title">Interações por tipo</h2>
        <p className="mt-1 mb-4 text-[13px] text-fg-3">Tudo o que as pessoas fizeram nos seus posts, Reels e stories no período.</p>
        <Breakdown totals={c} prev={p} />
      </section>

      {/* Por dia */}
      <section className="grid gap-4 lg:grid-cols-2">
        <div className="card p-5">
          <h2 className="section-title mb-3">Alcance por dia</h2>
          <DailyBars points={data.reachDaily} unit="contas alcançadas" />
        </div>
        <div className="card p-5">
          <h2 className="section-title mb-3">Novos seguidores por dia</h2>
          <DailyBars points={data.followerDaily} unit="novos seguidores" />
        </div>
      </section>

      {/* Automações */}
      <section className="card p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="section-title">Automações</h2>
          <Link href="/fluxos" className="text-[13px] text-fg-2 hover:text-fg">
            Ver fluxos
          </Link>
        </div>
        <p className="mt-1 mb-4 text-[13px] text-fg-3">Do comentário com a palavra-chave até o link entregue no direct.</p>
        <Funnel
          steps={[
            ["Comentários com palavra-chave", data.funnel.matched],
            ["Directs enviados", data.funnel.sent],
            ["Pedidos para seguir", data.funnel.gated],
            ["Seguiram e receberam o link", data.funnel.gateDelivered],
          ]}
        />
        <div className="mt-4 grid grid-cols-3 gap-3 border-t border-line pt-4 text-[13px]">
          <Mini label="Mensagens seguintes" value={data.funnel.followups} />
          <Mini label="Contatos novos" value={data.funnel.newContacts} />
          <Mini label="Falhas de envio" value={data.funnel.failed} />
        </div>
      </section>

      {/* Posts */}
      <section className="card overflow-hidden">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-5 py-3.5">
          <h2 className="section-title">Posts e Reels</h2>
          <p className="text-[12.5px] text-fg-3">Toque no nome da coluna para ordenar</p>
        </div>
        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>Post</th>
                {(Object.keys(SORTS) as SortKey[])
                  .filter((k) => k !== "recentes")
                  .map((k) => (
                    <th key={k} className="text-right">
                      <Link href={hrefWith({ ordem: k })} className={sort === k ? "text-fg" : "text-fg-3 hover:text-fg"}>
                        {SORTS[k][0]}
                        {sort === k ? " ↓" : ""}
                      </Link>
                    </th>
                  ))}
                <th className="text-right">Retenção</th>
              </tr>
            </thead>
            <tbody>
              {posts.map((post) => (
                <tr key={post.id}>
                  <td className="min-w-[260px]">
                    <a href={post.permalink ?? "#"} target="_blank" rel="noreferrer" className="flex items-center gap-3 no-underline">
                      <MediaThumb src={post.thumbnail} type={post.kind === "CARROSSEL" ? "CAROUSEL_ALBUM" : null} className="size-11" />
                      <span className="min-w-0">
                        <span className="line-clamp-1 max-w-[30ch] text-[13px] text-fg">{post.caption?.split("\n")[0] || "Sem legenda"}</span>
                        <span className="text-[12px] text-fg-3">
                          {post.kind === "REEL" ? "Reel" : post.kind === "CARROSSEL" ? "Carrossel" : post.kind === "VIDEO" ? "Vídeo" : "Foto"}
                          {post.timestamp ? ` · ${formatDateTime(new Date(post.timestamp))}` : ""}
                        </span>
                      </span>
                    </a>
                  </td>
                  <td className="text-right font-medium tabular-nums">{n(post.interactions)}</td>
                  <td className="text-right tabular-nums text-fg-2">{n(post.reach)}</td>
                  <td className="text-right tabular-nums text-fg-2">{n(post.views)}</td>
                  <td className="text-right tabular-nums text-fg-2">{n(post.likes)}</td>
                  <td className="text-right tabular-nums text-fg-2">{n(post.comments)}</td>
                  <td className="text-right tabular-nums text-fg-2">{n(post.shares)}</td>
                  <td className="text-right tabular-nums text-fg-2">{n(post.saved)}</td>
                  <td className="text-right tabular-nums text-fg-2">
                    {post.avgWatchSeconds == null ? "—" : `${post.avgWatchSeconds.toLocaleString("pt-BR")} s`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="border-t border-line px-5 py-3 text-[12px] text-fg-3">
          Retenção: tempo médio que cada pessoa assistiu o Reel. Posts publicados no período (ou os 12 mais recentes).
        </p>
      </section>

      {/* Melhores dias */}
      <section className="card p-5">
        <h2 className="section-title">Melhores dias para postar</h2>
        <p className="mt-1 mb-4 text-[13px] text-fg-3">Média de curtidas e comentários por post, nos seus últimos 50 posts.</p>
        <Weekdays buckets={data.weekdays} />
      </section>
    </div>
  );
}

function sinceLabel(ms: number) {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return "agora";
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.floor(h / 24);
  return `há ${d} ${d === 1 ? "dia" : "dias"}`;
}

function PeriodTab({ href, active, label }: { href: string; active: boolean; label: string }) {
  return (
    <Link
      href={href}
      className={`-mb-px border-b-2 px-3 py-2 text-[13.5px] no-underline ${
        active ? "border-fg font-medium text-fg" : "border-transparent text-fg-3 hover:text-fg"
      }`}
    >
      {label}
    </Link>
  );
}

function Delta({ value, prev }: { value: number; prev: number | undefined }) {
  if (prev == null || prev === 0) return null;
  const pct = Math.round(((value - prev) / prev) * 100);
  const up = pct >= 0;
  // Período anterior quase vazio (ex.: conta nova): porcentagem gigante não diz nada.
  if (pct > 999) return <span className="text-[12px] text-ok">↑ mais de 10x</span>;
  return (
    <span className={`text-[12px] tabular-nums ${up ? "text-ok" : "text-err"}`}>
      {up ? "↑" : "↓"} {Math.abs(pct).toLocaleString("pt-BR")}%
    </span>
  );
}

function Kpi({ label, value, prev, note }: { label: string; value: number; prev?: number; note?: string }) {
  return (
    <div className="card p-4">
      <p className="text-[12.5px] text-fg-3">{label}</p>
      <p className="mt-1.5 text-[22px] font-semibold leading-none tabular-nums">{full.format(value)}</p>
      <div className="mt-2 min-h-[18px] text-[12px] text-fg-3">{note ?? <Delta value={value} prev={prev} />}</div>
    </div>
  );
}

function Breakdown({ totals, prev }: { totals: AccountTotals; prev: AccountTotals | null }) {
  const rows: [string, keyof AccountTotals][] = [
    ["Curtidas", "likes"],
    ["Comentários", "comments"],
    ["Compartilhamentos", "shares"],
    ["Salvamentos", "saves"],
    ["Respostas aos stories", "replies"],
  ];
  const max = Math.max(1, ...rows.map(([, k]) => totals[k]));
  return (
    <div className="grid gap-3">
      {rows.map(([label, key]) => (
        <div key={key} className="grid grid-cols-[130px_1fr_auto] items-center gap-3 text-[13px] sm:grid-cols-[170px_1fr_auto]">
          <span className="text-fg-2">{label}</span>
          <span className="h-2.5 overflow-hidden rounded-full bg-panel-2">
            <span
              className="block h-full rounded-full"
              style={{ width: `${(totals[key] / max) * 100}%`, background: "var(--info)" }}
            />
          </span>
          <span className="flex min-w-[96px] items-baseline justify-end gap-2 tabular-nums">
            <span className="font-medium">{full.format(totals[key])}</span>
            <Delta value={totals[key]} prev={prev?.[key]} />
          </span>
        </div>
      ))}
    </div>
  );
}

function Funnel({ steps }: { steps: [string, number][] }) {
  const max = Math.max(1, ...steps.map(([, v]) => v));
  return (
    <div className="grid gap-2.5">
      {steps.map(([label, value]) => (
        <div key={label} className="grid grid-cols-[1fr_auto] items-center gap-3 text-[13px] sm:grid-cols-[220px_1fr_auto]">
          <span className="text-fg-2">{label}</span>
          <span className="hidden h-2.5 overflow-hidden rounded-full bg-panel-2 sm:block">
            <span className="block h-full rounded-full" style={{ width: `${(value / max) * 100}%`, background: "var(--info)" }} />
          </span>
          <span className="min-w-[48px] text-right font-medium tabular-nums">{full.format(value)}</span>
        </div>
      ))}
    </div>
  );
}

function Mini({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <p className="text-fg-3">{label}</p>
      <p className="mt-0.5 text-[16px] font-semibold tabular-nums">{full.format(value)}</p>
    </div>
  );
}

const WEEKDAYS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

function Weekdays({ buckets }: { buckets: { weekday: number; posts: number; avgInteractions: number }[] }) {
  const max = Math.max(1, ...buckets.map((b) => b.avgInteractions));
  const best = buckets.reduce((a, b) => (b.avgInteractions > a.avgInteractions ? b : a), buckets[0]);
  return (
    <div className="grid gap-2.5">
      {buckets.map((b) => (
        <div key={b.weekday} className="grid grid-cols-[90px_1fr_auto] items-center gap-3 text-[13px]">
          <span className={b === best && b.posts > 0 ? "font-medium text-fg" : "text-fg-2"}>{WEEKDAYS[b.weekday]}</span>
          <span className="h-2.5 overflow-hidden rounded-full bg-panel-2">
            <span
              className="block h-full rounded-full"
              style={{ width: `${(b.avgInteractions / max) * 100}%`, background: "var(--info)" }}
            />
          </span>
          <span className="min-w-[120px] text-right tabular-nums text-fg-2">
            <span className="font-medium text-fg">{full.format(b.avgInteractions)}</span> · {b.posts} posts
          </span>
        </div>
      ))}
    </div>
  );
}
