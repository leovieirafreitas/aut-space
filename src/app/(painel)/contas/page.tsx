import { Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Icon } from "@/components/icons";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { getSession } from "@/lib/session";
import { applyAccountTimeZone } from "@/lib/timezone";
import { listAccounts, type Account } from "@/lib/accounts";
import { INSTAGRAM_PERMISSIONS, type InstagramPermission } from "@/lib/instagram";
import { daysUntil, formatCount, formatDate } from "@/lib/format";

export const metadata: Metadata = { title: "Contas" };

const CONNECT_ERRORS: Record<string, string> = {
  negado: "Você cancelou o login no Instagram. Tente de novo quando quiser.",
  meta: "A Meta recusou o login. Confira se a conta é profissional e se você tem uma função no app (admin ou testador).",
  estado: "O login expirou ou começou em outra aba. Comece de novo por aqui.",
  codigo: "A Meta não devolveu o código de acesso. Tente de novo.",
  troca:
    "Não deu para trocar o código pelo token. Confira o App ID, a chave secreta, o ID da configuração e a URL de retorno no painel da Meta.",
  sem_conta: "Nenhuma conta do Instagram foi compartilhada no login. Conecte de novo e marque as contas.",
  nao_permitida: "Nenhuma das contas escolhidas está na lista de contas que podem entrar (ALLOWED_IG_USERNAMES).",
  banco: "O Instagram deixou entrar, mas a conta não foi salva no Supabase. A migration já rodou?",
  outro_login: "Essa conta do Instagram já está conectada em outro login do Aut Space.",
  config: "Falta configurar o app. Preencha o .env.local seguindo o README.",
};


export default function AccountsPage(props: PageProps<"/contas">) {
  return (
    <>
      <PageHeader
        title="Contas"
        description="As contas entram pelo login oficial da Meta. O token da sua empresa fica criptografado e é conferido todo dia."
        actions={
          <a href="/api/auth/instagram" className="btn">
            <Icon name="plus" />
            Conectar contas
          </a>
        }
      />
      <Suspense fallback={<AccountsSkeleton />}>
        <Accounts searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}

async function Accounts({ searchParams }: { searchParams: PageProps<"/contas">["searchParams"] }) {
  const session = await getSession();
  if (!session) redirect("/entrar");
  await applyAccountTimeZone();

  const { conectada, erro } = await searchParams;
  const connectError = typeof erro === "string" ? CONNECT_ERRORS[erro] : undefined;
  const connectedNow = Number(conectada) || 0;

  const result = await loadAccounts();
  if (!result.ok) {
    return (
      <Notice tone="err" icon="alert" className="">
        Não deu para ler as contas no banco. {result.error}
      </Notice>
    );
  }
  const { accounts, now } = result;

  return (
    <>
      {connectError && (
        <Notice tone="err" icon="alert" className="mb-4">
          {connectError}
        </Notice>
      )}
      {connectedNow > 0 && (
        <Notice tone="ok" icon="check" className="mb-4">
          {connectedNow === 1 ? "Conta conectada." : `${connectedNow} contas conectadas.`} O token já está salvo,
          criptografado.
        </Notice>
      )}

      {accounts.length === 0 ? (
        <div className="card grid place-items-center gap-3 px-6 py-16 text-center">
          <Icon name="instagram" className="size-8 text-fg-3" />
          <p className="text-fg-2">Nenhuma conta conectada ainda.</p>
          <a href="/api/auth/instagram" className="btn btn-solid">
            Entrar com Instagram
          </a>
        </div>
      ) : (
        <ul className="grid gap-4 lg:grid-cols-2">
          {accounts.map((account) => (
            <li key={account.id}>
              <AccountCard account={account} now={now} isYou={false} />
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

  let dot = "status-ok";
  let title: string;
  let detail: string;
  if (expired) {
    dot = "status-err";
    title = "O token não vale mais";
    detail = account.lastError ?? "Entre de novo para religar esta conta.";
  } else if (failing) {
    dot = "status-warn";
    title = "A última conferência falhou";
    detail = `${account.lastError ?? "Erro desconhecido."} O cron tenta de novo amanhã.`;
  } else if (daysLeft === null) {
    title = "Token da empresa, sem vencimento";
    detail = checked ? `Ativo · ${checked}` : "Ativo · o cron confere todo dia";
  } else {
    dot = expiringSoon ? "status-warn" : "status-ok";
    title = `Token válido por mais ${daysLeft} ${daysLeft === 1 ? "dia" : "dias"}`;
    detail = `Vence em ${formatDate(account.tokenExpiresAt!)}. Entre de novo antes disso${checked ? ` · ${checked}` : ""}.`;
  }

  return (
    <div className="flex items-start gap-3">
      <span className={`status ${dot} mt-0.5`}>{dot === "status-ok" ? "Ativo" : dot === "status-warn" ? "Atenção" : "Parado"}</span>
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
        <span className="grid size-12 flex-none place-items-center overflow-hidden rounded-full border border-line-2 bg-panel-2 [&>img]:size-full [&>img]:object-cover">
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
            <h2 className="truncate text-[16px]">@{account.username}</h2>
            {account.accountType && <span className="tag">{accountTypeLabel(account.accountType)}</span>}
            {isYou && <span className="status status-info">você</span>}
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
                className={`tag ${granted ? "" : "border-err/30 text-err"}`}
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
        <span className="text-[12px] text-fg-3">conectada em {formatDate(account.connectedAt)}</span>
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
      <dt className="text-[12px] text-fg-3">{label}</dt>
      <dd className="mt-1 text-lg font-medium tabular-nums">{value}</dd>
    </div>
  );
}

function AccountsSkeleton() {
  return (
    <ul className="grid gap-4 lg:grid-cols-2" aria-busy="true" aria-label="Carregando contas">
      {[0, 1].map((i) => (
        <li key={i} className="card h-[300px] animate-pulse bg-white/[0.02]" />
      ))}
    </ul>
  );
}
