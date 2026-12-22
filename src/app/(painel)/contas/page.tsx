import { Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Icon } from "@/components/icons";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { getSession } from "@/lib/session";
import { applyAccountTimeZone } from "@/lib/timezone";
import { currentAccount, KEEP_REMOVED_DAYS, listAccounts, MAX_ACCOUNTS, type Account } from "@/lib/accounts";
import { countPendingPosts } from "@/lib/agenda";
import { listAutomations } from "@/lib/automations";
import { INSTAGRAM_PERMISSIONS, type InstagramPermission } from "@/lib/instagram";
import { daysUntil, formatCount, formatDate } from "@/lib/format";
import { chooseAccountAction } from "../account-action";
import { RemoveAccount } from "./remove-account";

export const metadata: Metadata = { title: "Contas" };

const CONNECT_ERRORS: Record<string, string> = {
  negado: "Você cancelou o login no Instagram. Tente de novo quando quiser.",
  meta: "A Meta recusou o login. Confira se a conta é profissional e se você tem uma função no app (admin ou testador).",
  estado: "O login expirou ou começou em outra aba. Comece de novo por aqui.",
  codigo: "A Meta não devolveu o código de acesso. Tente de novo.",
  troca:
    "Não deu para trocar o código pelo token. Confira o App ID, a chave secreta, o ID da configuração e a URL de retorno no painel da Meta.",
  sem_conta: "Nenhuma conta do Instagram foi compartilhada no login. Conecte de novo e marque as contas.",
  banco: "O Instagram deixou entrar, mas a conta não foi salva no Supabase. A migration já rodou?",
  outro_login: "Essa conta do Instagram já está conectada em outro login do Aut Space.",
  removida_outro: `Essa conta foi removida há pouco de outro login do Aut Space. Ela pode voltar por lá, ou fica livre ${KEEP_REMOVED_DAYS} dias depois da remoção.`,
  remover: "Não deu para remover a conta. Se ela ainda aparece aqui, tente de novo.",
  remover_posts:
    "Os posts agendados foram cancelados, mas não deu para confirmar que a conta saiu. Se ela ainda aparece aqui, os fluxos continuam ligados: tente remover de novo.",
  config: "Falta configurar o app. Preencha o .env.local seguindo o README.",
};

/** Marcou no login da Meta mais contas novas do que cabem. */
function limitMessage(added: number, free: number) {
  if (free <= 0) return `O limite é de ${MAX_ACCOUNTS} contas e todas as vagas estão ocupadas. Nenhuma conta nova foi conectada.`;
  return (
    `Você marcou ${added} contas novas, mas só ${free === 1 ? "cabe mais 1" : `cabem mais ${free}`} (o limite é ${MAX_ACCOUNTS}). ` +
    "Nenhuma nova foi conectada: conecte de novo e marque só as que você quer usar aqui."
  );
}

export default function AccountsPage(props: PageProps<"/contas">) {
  return (
    <>
      <PageHeader
        title="Contas"
        description="As contas entram pelo login oficial da Meta. O token da sua empresa fica criptografado e é conferido todo dia."
        actions={
          <Suspense fallback={<div className="h-9" />}>
            <ConnectMore />
          </Suspense>
        }
      />
      <Suspense fallback={<AccountsSkeleton />}>
        <Accounts searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}

/** Quantas contas já entraram e o botão para mais uma, enquanto couber. */
async function ConnectMore() {
  if (!(await getSession())) return null;
  const count = (await listAccounts().catch(() => [])).length;
  return (
    <>
      <span className="text-[13px] tabular-nums text-fg-3">
        {count} de {MAX_ACCOUNTS} contas
      </span>
      {count > 0 && count < MAX_ACCOUNTS && (
        <a href="/api/auth/instagram" className="btn btn-solid">
          <Icon name="plus" />
          Conectar outra conta
        </a>
      )}
    </>
  );
}

async function Accounts({ searchParams }: { searchParams: PageProps<"/contas">["searchParams"] }) {
  const session = await getSession();
  if (!session) redirect("/entrar");
  await applyAccountTimeZone();

  const { conectada, voltou, removida, erro, novas, vagas } = await searchParams;
  const connectError =
    erro === "limite" ? limitMessage(Number(novas) || 0, Number(vagas) || 0) : typeof erro === "string" ? CONNECT_ERRORS[erro] : undefined;
  const connectedNow = Number(conectada) || 0;
  const removedNow = typeof removida === "string" && /^[\w.]{1,30}$/.test(removida) ? removida : null;

  const backNow = typeof voltou === "string" ? voltou.split(",") : [];

  const result = await loadAccounts();
  if (!result.ok) {
    return (
      <Notice tone="err" icon="alert" className="">
        Não deu para ler as contas no banco. {result.error}
      </Notice>
    );
  }
  const { accounts, now } = result;
  const openId = (await currentAccount())?.id;
  const cameBack = accounts.filter((a) => backNow.includes(a.username)).map((a) => `@${a.username}`);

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

      {cameBack.length > 0 && (
        <Notice tone="warn" icon="alert" className="mb-4">
          {cameBack.join(" e ")} {cameBack.length === 1 ? "tinha sido removida e voltou" : "tinham sido removidas e voltaram"}, com
          os fluxos que estavam ativos já rodando. Se não era para voltar, remova de novo e desmarque na tela da Meta.
        </Notice>
      )}
      {removedNow && !accounts.some((a) => a.username === removedNow) && (
        <Notice tone="ok" icon="check" className="mb-4">
          @{removedNow} foi removida. Os dados ficam guardados por {KEEP_REMOVED_DAYS} dias, caso você conecte de novo. Ao
          conectar outra conta, deixe @{removedNow} desmarcada na tela da Meta.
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
        <>
          <ul className="grid gap-4 lg:grid-cols-2">
            {accounts.map((account) => (
              <li key={account.id}>
                <AccountCard account={account} now={now} isOpen={account.id === openId} />
              </li>
            ))}
          </ul>
          <p className="mt-5 max-w-[80ch] text-[13px] text-fg-3">
            {accounts.length < MAX_ACCOUNTS
              ? `Dá para ter até ${MAX_ACCOUNTS} contas. Ao conectar mais uma, na tela da Meta deixe marcadas também as que já estão aqui e desmarcadas as que você removeu. A conta nova precisa ser profissional (Comercial ou Criador de conteúdo). `
              : `Você chegou ao limite de ${MAX_ACCOUNTS} contas. `}
            As automações rodam em todas ao mesmo tempo; a conta aberta só muda o que as telas mostram.
          </p>
        </>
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

function AccountCard({ account, now, isOpen }: { account: Account; now: number; isOpen: boolean }) {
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
            {isOpen && <span className="status status-info">Aberta no painel</span>}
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
        <div className="flex flex-wrap items-center gap-2">
          <Suspense fallback={<span className="h-[30px] w-[70px]" />}>
            <RemoveOption account={account} />
          </Suspense>
          {needsReconnect && (
            <a href="/api/auth/instagram" className="btn btn-sm">
              <Icon name="refresh" />
              Reconectar
            </a>
          )}
          {!isOpen && (
            <form action={chooseAccountAction}>
              <input type="hidden" name="conta" value={account.id} />
              <input type="hidden" name="de" value="/inicio" />
              <button type="submit" className="btn btn-sm">
                Abrir esta conta
              </button>
            </form>
          )}
        </div>
      </div>
    </article>
  );
}

/** O botão de remover já diz quantos fluxos param e quantos posts são cancelados. */
async function RemoveOption({ account }: { account: Account }) {
  const [flows, pendingPosts] = await Promise.all([
    listAutomations([account.id]).catch(() => null),
    countPendingPosts(account.id).catch(() => null),
  ]);
  return (
    <RemoveAccount
      account={{ id: account.id, username: account.username }}
      activeFlows={flows && flows.filter((flow) => flow.active).length}
      pendingPosts={pendingPosts}
      keepDays={KEEP_REMOVED_DAYS}
    />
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
