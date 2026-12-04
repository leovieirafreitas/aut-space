import "server-only";
import { db } from "./db";
import { decryptSecret, encryptSecret } from "./crypto";
import { getInstagramProfile, inspectToken, type InstagramProfile, type TokenInfo } from "./instagram";
import { currentOwner } from "./owner";
import type { Owner } from "./session";

/*
  Camada de dados das contas. O token nunca sai daqui descriptografado,
  e nenhuma consulta de tela seleciona a coluna do token.
*/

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
};

const PUBLIC_COLUMNS =
  "id, ig_user_id, username, name, account_type, profile_picture_url, followers_count, follows_count, media_count, permissions, token_expires_at, token_checked_at, status, last_error, connected_at";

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
}

/** Salva (ou atualiza) uma conta conectada pelo login, com o token criptografado. */
export async function saveConnectedAccount(input: {
  profile: InstagramProfile;
  accessToken: string;
  token: TokenInfo;
  clientBusinessId: string | null;
  owner: Owner;
}) {
  const { data: existing, error: readError } = await db()
    .from("accounts")
    .select("owner")
    .eq("ig_user_id", input.profile.igUserId)
    .maybeSingle<{ owner: Owner }>();
  if (readError) throw new Error(`Supabase: ${readError.message}`);
  if (existing && existing.owner !== input.owner) {
    throw new AccountOwnedElsewhereError(`@${input.profile.username} já está conectada em outro login.`);
  }

  const now = new Date();
  const { error } = await db()
    .from("accounts")
    .upsert(
      {
        ig_user_id: input.profile.igUserId,
        owner: input.owner,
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
  if (error) throw new Error(`Supabase: ${error.message}`);
}

/** Contas do dono de quem está usando o painel. */
export async function listAccounts(): Promise<Account[]> {
  const owner = await currentOwner();
  const { data, error } = await db()
    .from("accounts")
    .select(PUBLIC_COLUMNS)
    .eq("owner", owner)
    .order("connected_at", { ascending: true })
    .returns<AccountRow[]>();
  if (error) throw new Error(`Supabase: ${error.message}`);
  return (data ?? []).map(toAccount);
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
        .eq("id", row.id);
      if (updateError) throw new Error(`Supabase: ${updateError.message}`);
      report.ok.push(username);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await db()
        .from("accounts")
        .update({ status: "error", last_error: message, token_checked_at: now.toISOString() })
        .eq("id", row.id);
      report.failed.push({ username, error: message });
    }
  }

  return report;
}
