import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { db } from "./db";
import { decryptSecret, encryptSecret } from "./crypto";
import { getInstagramProfile, inspectToken, type InstagramProfile, type TokenInfo } from "./instagram";
import { remember } from "./memory";
import { currentOwner } from "./owner";
import { markBack, markRemoved } from "./removed";
import type { Owner } from "./session";

/*
  Camada de dados das contas. O token nunca sai daqui descriptografado,
  e nenhuma consulta de tela seleciona a coluna do token.
*/

/** Quantas contas do Instagram cada login pode conectar. */
export const MAX_ACCOUNTS = 3;

/**
 * Conta removida pelo botão: sai do painel e para de rodar, mas os dados ficam guardados por um tempo, para o caso de
 * ela voltar. Ela muda de dono ("admin" vira "removida:admin"), perde o token e fica como vencida, que é o que o motor
 * já pula. A política de privacidade promete apagar em até 30 dias.
 */
const REMOVED = "removida:";
export const KEEP_REMOVED_DAYS = 28;

/** Cookie com a conta aberta no painel. */
export const ACCOUNT_COOKIE = "aut_conta";

export type AccountStatus = "active" | "expired" | "error";

export type Account = {
  id: string;
  igUserId: string;
  username: string;
  name: string | null;
  accountType: string | null;
  profilePictureUrl: string | null;
  followersCount: number | null;
  followsCount: number | null;
  mediaCount: number | null;
  permissions: string[];
  /** null quando o token não vence. */
  tokenExpiresAt: Date | null;
  tokenCheckedAt: Date | null;
  status: AccountStatus;
  lastError: string | null;
  connectedAt: Date;
  /** Fuso do navegador de quem usa o painel. */
  timezone: string;
};

const PUBLIC_COLUMNS =
  "id, ig_user_id, username, name, account_type, profile_picture_url, followers_count, follows_count, media_count, permissions, token_expires_at, token_checked_at, status, last_error, connected_at, timezone";

type AccountRow = {
  id: string;
  ig_user_id: string;
  username: string;
  name: string | null;
  account_type: string | null;
  profile_picture_url: string | null;
  followers_count: number | null;
  follows_count: number | null;
  media_count: number | null;
  permissions: string[] | null;
  token_expires_at: string | null;
  token_checked_at: string | null;
  status: AccountStatus;
  last_error: string | null;
  connected_at: string;
  timezone: string;
};

const toDate = (value: string | null) => (value ? new Date(value) : null);

function toAccount(row: AccountRow): Account {
  return {
    id: row.id,
    igUserId: row.ig_user_id,
    username: row.username,
    name: row.name,
    accountType: row.account_type,
    profilePictureUrl: row.profile_picture_url,
    followersCount: row.followers_count,
    followsCount: row.follows_count,
    mediaCount: row.media_count,
    permissions: row.permissions ?? [],
    tokenExpiresAt: toDate(row.token_expires_at),
    tokenCheckedAt: toDate(row.token_checked_at),
    status: row.status,
    lastError: row.last_error,
    connectedAt: new Date(row.connected_at),
    timezone: row.timezone,
  };
}

function profileColumns(profile: InstagramProfile) {
  return {
    username: profile.username,
    name: profile.name,
    profile_picture_url: profile.profilePictureUrl,
    followers_count: profile.followersCount,
    follows_count: profile.followsCount,
    media_count: profile.mediaCount,
  };
}

function tokenColumns(token: TokenInfo, checkedAt: Date) {
  return {
    permissions: token.scopes,
    token_expires_at: token.expiresAt?.toISOString() ?? null,
    token_checked_at: checkedAt.toISOString(),
  };
}

/** A conta já está conectada por outro dono: ninguém tira a conta de outro login. */
export class AccountOwnedElsewhereError extends Error {
  name = "AccountOwnedElsewhereError";
  constructor(
    message: string,
    /** O outro login já removeu a conta, mas os dados dela ainda estão no prazo de voltar. */
    readonly removed: boolean,
  ) {
    super(message);
  }
}

/**
 * Salva (ou atualiza) uma conta conectada pelo login, com o token criptografado. Devolve se ela tinha sido removida e
 * voltou, com os fluxos que estavam ativos.
 */
export async function saveConnectedAccount(input: {
  profile: InstagramProfile;
  accessToken: string;
  token: TokenInfo;
  clientBusinessId: string | null;
  owner: Owner;
}): Promise<boolean> {
  const { data: existing, error: readError } = await db()
    .from("accounts")
    .select("id, owner")
    .eq("ig_user_id", input.profile.igUserId)
    .maybeSingle<{ id: string; owner: string }>();
  if (readError) throw new Error(`Supabase: ${readError.message}`);
  const comingBack = existing?.owner === REMOVED + input.owner;
  if (existing && existing.owner !== input.owner && !comingBack) {
    const removed = existing.owner.startsWith(REMOVED);
    throw new AccountOwnedElsewhereError(
      `@${input.profile.username} ${removed ? "foi removida há pouco de" : "já está conectada em"} outro login.`,
      removed,
    );
  }

  const now = new Date();
  if (comingBack) {
    // Como ao religar um fluxo: só valem comentários de agora em diante. Antes de a conta voltar a rodar, para ninguém
    // receber de uma vez os directs de tudo que comentaram enquanto ela esteve fora.
    const { error: flowsError } = await db()
      .from("automations")
      .update({ starts_at: now.toISOString(), last_polled_at: null })
      .eq("account_id", existing!.id)
      .eq("active", true);
    if (flowsError) throw new Error(`Supabase: ${flowsError.message}`);
    // Os posts foram cancelados na remoção. Se um escapou por estar saindo naquele segundo, não sai agora, fora de hora.
    const { error: postsError } = await db()
      .from("scheduled_posts")
      .update({ status: "canceled" })
      .eq("account_id", existing!.id)
      .in("status", ["scheduled", "publishing"]);
    if (postsError) throw new Error(`Supabase: ${postsError.message}`);
  }
  // Conta nova: já entra com o fuso das outras contas deste login.
  const sibling = existing
    ? null
    : (await db().from("accounts").select("timezone").eq("owner", input.owner).limit(1).maybeSingle<{ timezone: string }>()).data;
  const { error } = await db()
    .from("accounts")
    .upsert(
      {
        ig_user_id: input.profile.igUserId,
        owner: input.owner,
        ...(sibling ? { timezone: sibling.timezone } : {}),
        ...(comingBack ? { connected_at: now.toISOString() } : {}),
        ...profileColumns(input.profile),
        ...tokenColumns(input.token, now),
        client_business_id: input.clientBusinessId,
        access_token_enc: encryptSecret(input.accessToken),
        token_refreshed_at: now.toISOString(),
        status: "active",
        last_error: null,
      },
      { onConflict: "ig_user_id" },
    );
  // Mesmo com erro: a gravação pode ter chegado sem a resposta voltar. Se não chegou, o banco ainda a tem como vencida.
  if (existing) markBack(existing.id);
  if (error) throw new Error(`Supabase: ${error.message}`);
  return comingBack;
}

/** IDs do Instagram já conectados neste login. Vai direto ao banco: é o que decide se cabe mais uma conta. */
export async function connectedIgUserIds(owner: Owner): Promise<Set<string>> {
  const { data, error } = await db().from("accounts").select("ig_user_id").eq("owner", owner).returns<{ ig_user_id: string }[]>();
  if (error) throw new Error(`Supabase: ${error.message}`);
  return new Set((data ?? []).map((row) => row.ig_user_id));
}

/**
 * Tira uma conta do painel e libera a vaga. O token é apagado na hora; o resto espera KEEP_REMOVED_DAYS.
 * Devolve o que falta para desligar os avisos na Meta, ou null se a conta não é de quem pediu. Se ela já tinha sido
 * removida por este login (outra aba), também conta como feito.
 */
export async function disconnectAccount(
  accountId: string,
): Promise<{ igUserId: string; username: string; token: string | null } | null> {
  const owner = await currentOwner();
  const { data, error } = await db()
    .from("accounts")
    .select("owner, ig_user_id, username, access_token_enc, status")
    .eq("id", accountId)
    .in("owner", [owner, REMOVED + owner])
    .maybeSingle<{ owner: string; ig_user_id: string; username: string; access_token_enc: string; status: AccountStatus }>();
  if (error) throw new Error(`Supabase: ${error.message}`);
  if (!data) return null;
  if (data.owner !== owner) return { igUserId: data.ig_user_id, username: data.username, token: null };

  const { error: updateError } = await db()
    .from("accounts")
    .update({
      owner: REMOVED + owner,
      status: "expired",
      access_token_enc: "",
      // O acesso acabou agora: é daqui que contam os dias até apagar.
      token_expires_at: new Date().toISOString(),
      last_error: null,
    })
    .eq("id", accountId)
    .eq("owner", owner);
  if (updateError) {
    // A gravação pode ter chegado sem a resposta voltar: confere antes de dizer que não deu.
    const { data: now } = await db().from("accounts").select("owner").eq("id", accountId).maybeSingle<{ owner: string }>();
    if (now?.owner !== REMOVED + owner) throw new Error(`Supabase: ${updateError.message}`);
  }
  markRemoved(accountId);

  let token: string | null = null;
  try {
    if (data.status !== "expired") token = decryptSecret(data.access_token_enc);
  } catch {
    // Token ilegível: não dá para desligar os avisos, e os que chegarem são ignorados.
  }
  return { igUserId: data.ig_user_id, username: data.username, token };
}

/** Apaga de vez as contas removidas há mais de KEEP_REMOVED_DAYS, com tudo que pende delas. Devolve os @. */
export async function deleteRemovedAccounts(): Promise<string[]> {
  const { data, error } = await db()
    .from("accounts")
    .delete()
    .like("owner", `${REMOVED}%`)
    .eq("status", "expired")
    .lt("token_expires_at", new Date(Date.now() - KEEP_REMOVED_DAYS * 24 * 60 * 60_000).toISOString())
    .select("username")
    .returns<{ username: string }[]>();
  if (error) throw new Error(`Supabase: ${error.message}`);
  return (data ?? []).map((row) => row.username);
}

/** Contas do dono de quem está usando o painel, na ordem em que entraram. */
export const listAccounts = cache(async (): Promise<Account[]> => {
  const owner = await currentOwner();
  return remember(`contas ${owner}`, ["accounts"], async () => {
    const { data, error } = await db()
      .from("accounts")
      .select(PUBLIC_COLUMNS)
      .eq("owner", owner)
      .order("connected_at", { ascending: true })
      .returns<AccountRow[]>();
    if (error) throw new Error(`Supabase: ${error.message}`);
    return (data ?? []).map(toAccount);
  });
});

/** Nenhuma conta tem este id: serve de filtro quando o dono ainda não conectou conta nenhuma. */
const NO_ACCOUNT = "00000000-0000-0000-0000-000000000000";

/** IDs das contas do dono atual. Nunca vem vazia, para o filtro .in() não liberar nem quebrar a consulta. */
export async function ownedAccountIds(): Promise<string[]> {
  const ids = (await listAccounts()).map((account) => account.id);
  return ids.length > 0 ? ids : [NO_ACCOUNT];
}

/** true se a conta é do dono atual. */
export async function ownsAccount(accountId: string): Promise<boolean> {
  return (await ownedAccountIds()).includes(accountId);
}

/**
 * A conta aberta no painel: a escolhida no menu ou, sem escolha, a primeira que está funcionando.
 * O cookie só vale se a conta for do dono de quem entrou.
 */
export const currentAccount = cache(async (): Promise<Account | null> => {
  const accounts = await listAccounts();
  const chosen = (await cookies()).get(ACCOUNT_COOKIE)?.value;
  return accounts.find((a) => a.id === chosen) ?? accounts.find((a) => a.status !== "expired") ?? accounts[0] ?? null;
});

/** O que é preciso para falar com a Meta em nome de uma conta do dono atual. */
export async function accountAccess(accountId: string): Promise<{ id: string; igUserId: string; username: string; token: string }> {
  if (!(await ownsAccount(accountId))) throw new Error("Conta não encontrada. Recarregue a página.");
  const { data, error } = await db()
    .from("accounts")
    .select("ig_user_id, username, access_token_enc, status")
    .eq("id", accountId)
    .maybeSingle<{ ig_user_id: string; username: string; access_token_enc: string; status: AccountStatus }>();
  if (error) throw new Error(`Supabase: ${error.message}`);
  if (!data) throw new Error("Conta não encontrada. Recarregue a página.");
  if (data.status === "expired") throw new Error(`O acesso de @${data.username} venceu. Reconecte a conta em Contas.`);
  return { id: accountId, igUserId: data.ig_user_id, username: data.username, token: decryptSecret(data.access_token_enc) };
}

export type SyncReport = {
  checkedAt: string;
  ok: string[];
  expired: string[];
  failed: { username: string; error: string }[];
};

/**
 * Cron diário: confere cada token na Meta (debug_token), guarda permissões e validade,
 * e atualiza seguidores, foto e contagem de posts. Token inválido vira "expired":
 * a pessoa precisa entrar de novo.
 */
export async function syncAccounts(): Promise<SyncReport> {
  const now = new Date();
  const report: SyncReport = { checkedAt: now.toISOString(), ok: [], expired: [], failed: [] };

  const { data, error } = await db()
    .from("accounts")
    .select("id, ig_user_id, username, access_token_enc")
    .neq("status", "expired");
  if (error) throw new Error(`Supabase: ${error.message}`);

  // Um login cobre várias contas com o mesmo token: confere cada token uma vez só.
  const inspected = new Map<string, Promise<TokenInfo>>();

  for (const row of data ?? []) {
    const username = row.username as string;
    try {
      const token = decryptSecret(row.access_token_enc as string);
      if (!inspected.has(token)) inspected.set(token, inspectToken(token));
      const info = await inspected.get(token)!;

      if (!info.isValid || (info.expiresAt && info.expiresAt <= now)) {
        await db()
          .from("accounts")
          .update({
            status: "expired",
            token_checked_at: now.toISOString(),
            last_error: "A Meta não aceita mais este token. Entre de novo para reconectar a conta.",
          })
          .eq("id", row.id);
        report.expired.push(username);
        continue;
      }

      let profile: InstagramProfile | null = null;
      try {
        profile = await getInstagramProfile(token, row.ig_user_id as string);
      } catch {
        // perfil é bônus; o importante é o token
      }

      const { error: updateError } = await db()
        .from("accounts")
        .update({
          ...(profile ? profileColumns(profile) : {}),
          ...tokenColumns(info, now),
          status: "active",
          last_error: null,
        })
        .eq("id", row.id)
        // Removida enquanto a conferência rodava: continua removida.
        .neq("status", "expired");
      if (updateError) throw new Error(`Supabase: ${updateError.message}`);
      report.ok.push(username);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await db()
        .from("accounts")
        .update({ status: "error", last_error: message, token_checked_at: now.toISOString() })
        .eq("id", row.id)
        .neq("status", "expired");
      report.failed.push({ username, error: message });
    }
  }

  return report;
}
