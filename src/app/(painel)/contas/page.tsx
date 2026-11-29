import { Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Icon, type IconName } from "@/components/icons";
import { getSession } from "@/lib/session";
import { listAccounts, type Account } from "@/lib/accounts";
import { INSTAGRAM_PERMISSIONS, type InstagramPermission } from "@/lib/instagram";
import { daysUntil, formatCount, formatDate } from "@/lib/format";

export const metadata: Metadata = { title: "Contas" };

export default function AccountsPage(props: PageProps<"/contas">) {
  return (
    <main className="wrap flex-1 py-12 md:py-16">
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <p className="eyebrow">Fase 0 · conexão</p>
          <h1 className="grad mt-3 text-[clamp(40px,5.4vw,60px)] leading-none tracking-[-0.012em]">
            Contas <em>conectadas</em>
          </h1>
          <p className="mt-4 max-w-[58ch] text-fg-2">
            As contas entram pelo login oficial da Meta. O token da sua empresa fica criptografado no banco e é
            conferido todo dia.
          </p>
        </div>
        <a href="/api/auth/instagram" className="btn">
          <Icon name="plus" />
          Conectar contas
        </a>
      </div>

      <Suspense fallback={<AccountsSkeleton />}>
        <Accounts searchParams={props.searchParams} />
      </Suspense>

      <ComingNext />
    </main>
  );
}

async function Accounts({ searchParams }: { searchParams: PageProps<"/contas">["searchParams"] }) {
  const session = await getSession();
  if (!session) redirect("/");

  const { conectada } = await searchParams;
  const connectedNow = Number(conectada) || 0;

  const result = await loadAccounts();
  if (!result.ok) {
    return (
      <Notice tone="err" icon="alert" className="mt-10">
        Não deu para ler as contas no banco. {result.error}
      </Notice>
    );
  }
  const { accounts, now } = result;

  return (
    <>
      {connectedNow > 0 && (
        <Notice tone="ok" icon="check" className="mt-10">
          {connectedNow === 1 ? "Conta conectada." : `${connectedNow} contas conectadas.`} O token já está salvo,
          criptografado.
        </Notice>
      )}

      {accounts.length === 0 ? (
        <div className="card mt-10 grid place-items-center gap-3 px-6 py-16 text-center">
          <Icon name="instagram" className="size-8 text-fg-3" />
          <p className="text-fg-2">Nenhuma conta conectada ainda.</p>
          <a href="/api/auth/instagram" className="btn btn-solid">
            Entrar com Instagram
          </a>
        </div>
      ) : (
        <ul className="mt-10 grid gap-4 lg:grid-cols-2">
          {accounts.map((account) => (
            <li key={account.id}>
              <AccountCard account={account} now={now} isYou={account.igUserId === session.igUserId} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Lê as contas e fixa o "agora" uma vez, para todos os cartões calcularem a validade igual. */
async function loadAccounts(): Promise<{ ok: true; accounts: Account[]; now: number } | { ok: false; error: string }> {
  try {
    const accounts = await listAccounts();
    return { ok: true, accounts, now: Date.now() };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "" };
  }
}

const PERMISSION_LABELS: Record<InstagramPermission, string> = {
  instagram_basic: "Perfil e posts",
  instagram_content_publish: "Publicar",
  instagram_manage_comments: "Comentários",
  instagram_manage_messages: "Direct",
  instagram_manage_insights: "Métricas",
};

function TokenStatus({ account, now }: { account: Account; now: number }) {
  const daysLeft = account.tokenExpiresAt ? daysUntil(account.tokenExpiresAt, now) : null;
  const expired = account.status === "expired" || (daysLeft !== null && daysLeft <= 0);
  const failing = !expired && account.status === "error";
  const expiringSoon = !expired && !failing && daysLeft !== null && daysLeft <= 7;
  const checked = account.tokenCheckedAt ? `conferido em ${formatDate(account.tokenCheckedAt)}` : null;

  let dot = "";
  let title: string;
  let detail: string;
  if (expired) {
    dot = "dot-err";
    title = "O token não vale mais";
    detail = account.lastError ?? "Entre de novo para religar esta conta.";
  } else if (failing) {
    dot = "dot-warn";
    title = "A última conferência falhou";
    detail = `${account.lastError ?? "Erro desconhecido."} O cron tenta de novo amanhã.`;
  } else if (daysLeft === null) {
    title = "Token da empresa, sem vencimento";
    detail = checked ? `Ativo · ${checked}` : "Ativo · o cron confere todo dia";
  } else {
    dot = expiringSoon ? "dot-warn" : "";
    title = `Token válido por mais ${daysLeft} ${daysLeft === 1 ? "dia" : "dias"}`;
    detail = `Vence em ${formatDate(account.tokenExpiresAt!)}. Entre de novo antes disso${checked ? ` · ${checked}` : ""}.`;
  }

  return (
    <div className="flex items-start gap-3">
      <i className={`dot mt-[7px] ${dot}`} />
      <div className="min-w-0 text-sm">
        <p className="text-fg">{title}</p>
        <p className="break-words text-fg-3">{detail}</p>
      </div>
    </div>
  );
}

function AccountCard({ account, now, isYou }: { account: Account; now: number; isYou: boolean }) {
  const missing = INSTAGRAM_PERMISSIONS.filter((p) => !account.permissions.includes(p));
  const needsReconnect =
    account.status !== "active" ||
    missing.length > 0 ||
    (account.tokenExpiresAt !== null && daysUntil(account.tokenExpiresAt, now) <= 7);

  return (
    <article className="card flex h-full flex-col">
      <div className="flex items-center gap-3.5 p-5">
        <span className="ig-ring size-12">
          {account.profilePictureUrl ? (
            // Foto vem do CDN do Instagram e a URL muda com o tempo; <img> simples basta.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={account.profilePictureUrl} alt="" referrerPolicy="no-referrer" />
          ) : (
            <span className="grid place-items-center font-mono text-xs font-semibold">
              {account.username.slice(0, 2).toUpperCase()}
            </span>
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="truncate font-sans text-[17px] font-medium tracking-[-0.01em]">@{account.username}</h2>
            {account.accountType && <span className="pill">{accountTypeLabel(account.accountType)}</span>}
            {isYou && <span className="pill border-info/30 text-info">você</span>}
          </div>
          {account.name && <p className="truncate text-sm text-fg-3">{account.name}</p>}
        </div>
      </div>

      <dl className="grid grid-cols-3 border-y border-line">
        <Stat label="Seguidores" value={formatCount(account.followersCount)} />
        <Stat label="Seguindo" value={formatCount(account.followsCount)} />
        <Stat label="Posts" value={formatCount(account.mediaCount)} />
      </dl>

      <div className="grid flex-1 gap-4 p-5">
        <TokenStatus account={account} now={now} />

        <ul className="flex flex-wrap gap-1.5" aria-label="Permissões aprovadas">
          {INSTAGRAM_PERMISSIONS.map((permission) => {
            const granted = account.permissions.includes(permission);
            return (
              <li
                key={permission}
                className={`pill ${granted ? "" : "border-err/30 text-err"}`}
                title={granted ? permission : `${permission} não foi concedida`}
              >
                <Icon name={granted ? "check" : "x"} className="size-3" />
                {PERMISSION_LABELS[permission]}
              </li>
            );
          })}
        </ul>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3.5">
        <span className="font-mono text-[11px] text-fg-3">conectada em {formatDate(account.connectedAt)}</span>
        {needsReconnect && (
          <a href="/api/auth/instagram" className="btn btn-sm">
            <Icon name="refresh" />
            Reconectar
          </a>
        )}
      </div>
    </article>
  );
}

function accountTypeLabel(type: string) {
  const normalized = type.toLowerCase();
  if (normalized === "business") return "Business";
  if (normalized === "media_creator" || normalized === "creator") return "Creator";
  return type;
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-5 py-3.5 [&+&]:border-l [&+&]:border-line">
      <dt className="font-mono text-[10.5px] tracking-[0.1em] text-fg-3 uppercase">{label}</dt>
      <dd className="mt-1 text-lg font-medium tabular-nums">{value}</dd>
    </div>
  );
}

function Notice({
  tone,
  icon,
  className = "",
  children,
}: {
  tone: "ok" | "err";
  icon: IconName;
  className?: string;
  children: React.ReactNode;
}) {
  const colors = tone === "ok" ? "border-ok/25 bg-ok/5 [&>svg]:text-ok" : "border-err/30 bg-err/5 [&>svg]:text-err";
  return (
    <div role="status" className={`flex items-start gap-3 rounded-xl border px-4 py-3 text-sm ${colors} ${className}`}>
      <Icon name={icon} className="mt-0.5 size-4" />
      <span className="min-w-0 break-words">{children}</span>
    </div>
  );
}

function AccountsSkeleton() {
  return (
    <ul className="mt-10 grid gap-4 lg:grid-cols-2" aria-busy="true" aria-label="Carregando contas">
      {[0, 1].map((i) => (
        <li key={i} className="card h-[300px] animate-pulse bg-white/[0.02]" />
      ))}
    </ul>
  );
}

const NEXT: { phase: string; icon: IconName; title: string; body: string }[] = [
  {
    phase: "Fase 1",
    icon: "bolt",
    title: "Gatilhos",
    body: "Comentou a palavra no post, recebe o direct e uma resposta pública. Lendo comentários a cada minuto.",
  },
  {
    phase: "Fase 2",
    icon: "cal",
    title: "Agenda",
    body: "Sobe a mídia, escolhe a hora e o nosso agendador publica. Dá para ligar um gatilho no post.",
  },
  {
    phase: "Fase 3",
    icon: "chart",
    title: "Dados",
    body: "Alcance, salvamentos, comentários e directs por post, com os melhores horários.",
  },
];

function ComingNext() {
  return (
    <section className="mt-16 border-t border-line pt-10">
      <p className="eyebrow">Depois desta fase</p>
      <ol className="mt-5 grid gap-4 md:grid-cols-3">
        {NEXT.map((item) => (
          <li key={item.title} className="card p-5">
            <div className="flex items-center justify-between">
              <Icon name={item.icon} className="size-5 text-fg-2" />
              <span className="pill">{item.phase}</span>
            </div>
            <h3 className="mt-4 text-[16px] font-medium">{item.title}</h3>
            <p className="mt-1 text-sm text-fg-2">{item.body}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
