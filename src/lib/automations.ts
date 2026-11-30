import "server-only";
import { db } from "./db";
import { decryptSecret } from "./crypto";
import { getMedia, listMedia, type InstagramMedia } from "./instagram";

/* Leitura e escrita dos gatilhos, execuções e contatos para as telas do painel. */

export type Automation = {
  id: string;
  accountId: string;
  accountUsername: string | null;
  name: string;
  template: string;
  mediaId: string;
  mediaPermalink: string | null;
  mediaCaption: string | null;
  mediaThumbnailUrl: string | null;
  mediaType: string | null;
  keywords: string[];
  dmText: string;
  linkUrl: string | null;
  publicReplyText: string | null;
  gateText: string | null;
  nudgeText: string | null;
  active: boolean;
  startsAt: Date;
  lastPolledAt: Date | null;
  lastError: string | null;
  createdAt: Date;
};

export type AutomationStats = { matched: number; sent: number; failed: number; duplicates: number };

type AutomationRow = {
  id: string;
  account_id: string;
  name: string;
  template: string;
  media_id: string;
  media_permalink: string | null;
  media_caption: string | null;
  media_thumbnail_url: string | null;
  media_type: string | null;
  keywords: string[];
  dm_text: string;
  link_url: string | null;
  public_reply_text: string | null;
  gate_text: string | null;
  nudge_text: string | null;
  active: boolean;
  starts_at: string;
  last_polled_at: string | null;
  last_error: string | null;
  created_at: string;
  accounts: { username: string } | null;
};

const COLUMNS =
  "id, account_id, name, template, media_id, media_permalink, media_caption, media_thumbnail_url, media_type, keywords, dm_text, link_url, public_reply_text, gate_text, nudge_text, active, starts_at, last_polled_at, last_error, created_at, accounts(username)";

const toDate = (value: string | null) => (value ? new Date(value) : null);

function toAutomation(row: AutomationRow): Automation {
  return {
    id: row.id,
    accountId: row.account_id,
    accountUsername: row.accounts?.username ?? null,
    name: row.name,
    template: row.template,
    mediaId: row.media_id,
    mediaPermalink: row.media_permalink,
    mediaCaption: row.media_caption,
    mediaThumbnailUrl: row.media_thumbnail_url,
    mediaType: row.media_type,
    keywords: row.keywords,
    dmText: row.dm_text,
    linkUrl: row.link_url,
    publicReplyText: row.public_reply_text,
    gateText: row.gate_text,
    nudgeText: row.nudge_text,
    active: row.active,
    startsAt: new Date(row.starts_at),
    lastPolledAt: toDate(row.last_polled_at),
    lastError: row.last_error,
    createdAt: new Date(row.created_at),
  };
}

function check<T>(result: { data: T; error: { message: string } | null }): T {
  if (result.error) throw new Error(`Supabase: ${result.error.message}`);
  return result.data;
}

export async function listAutomations(): Promise<(Automation & { stats: AutomationStats })[]> {
  const rows = check(
    await db().from("automations").select(COLUMNS).order("created_at", { ascending: false }).returns<AutomationRow[]>(),
  );
  const runs = check(
    await db().from("automation_runs").select("automation_id, dm_status").returns<{ automation_id: string; dm_status: string }[]>(),
  );
  const stats = new Map<string, AutomationStats>();
  for (const run of runs ?? []) {
    const s = stats.get(run.automation_id) ?? { matched: 0, sent: 0, failed: 0, duplicates: 0 };
    s.matched++;
    if (run.dm_status === "sent") s.sent++;
    if (run.dm_status === "failed") s.failed++;
    if (run.dm_status === "skipped_duplicate") s.duplicates++;
    stats.set(run.automation_id, s);
  }
  return (rows ?? []).map((row) => ({
    ...toAutomation(row),
    stats: stats.get(row.id) ?? { matched: 0, sent: 0, failed: 0, duplicates: 0 },
  }));
}

export async function getAutomation(id: string): Promise<Automation | null> {
  const row = check(await db().from("automations").select(COLUMNS).eq("id", id).maybeSingle().returns<AutomationRow | null>());
  return row ? toAutomation(row) : null;
}

export type Run = {
  id: string;
  commentId: string;
  commenterUsername: string | null;
  commentText: string | null;
  commentedAt: Date | null;
  keyword: string | null;
  dmStatus: string;
  dmError: string | null;
  replyStatus: string;
  replyError: string | null;
  createdAt: Date;
};

export async function listRuns(automationId: string, limit = 50): Promise<Run[]> {
  const rows = check(
    await db()
      .from("automation_runs")
      .select("id, comment_id, commenter_username, comment_text, commented_at, keyword, dm_status, dm_error, reply_status, reply_error, created_at")
      .eq("automation_id", automationId)
      .order("created_at", { ascending: false })
      .limit(limit),
  );
  return (rows ?? []).map((r) => ({
    id: r.id,
    commentId: r.comment_id,
    commenterUsername: r.commenter_username,
    commentText: r.comment_text,
    commentedAt: toDate(r.commented_at),
    keyword: r.keyword,
    dmStatus: r.dm_status,
    dmError: r.dm_error,
    replyStatus: r.reply_status,
    replyError: r.reply_error,
    createdAt: new Date(r.created_at),
  }));
}

export type NewAutomation = {
  accountId: string;
  name: string;
  template: string;
  mediaId: string;
  keywords: string[];
  dmText: string;
  linkUrl: string | null;
  publicReplyText: string | null;
  gateText: string | null;
  nudgeText: string | null;
};

/** Cria o gatilho já com os dados do post (miniatura, legenda, link) copiados da Meta. */
export async function createAutomation(input: NewAutomation): Promise<string> {
  const token = await accountToken(input.accountId);
  const media = await getMedia(token, input.mediaId);
  const row = check(
    await db()
      .from("automations")
      .insert({
        account_id: input.accountId,
        name: input.name,
        template: input.template,
        media_id: media.id,
        media_permalink: media.permalink,
        media_caption: media.caption,
        media_thumbnail_url: media.thumbnailUrl ?? media.mediaUrl,
        media_type: media.mediaType,
        keywords: input.keywords,
        dm_text: input.dmText,
        link_url: input.linkUrl,
        public_reply_text: input.publicReplyText,
        gate_text: input.gateText,
        nudge_text: input.nudgeText,
      })
      .select("id")
      .single<{ id: string }>(),
  );
  if (!row) throw new Error("Supabase: o gatilho não foi criado.");
  return row.id;
}

export async function setAutomationActive(id: string, active: boolean) {
  // Ao religar, só valem comentários feitos a partir de agora.
  check(
    await db()
      .from("automations")
      .update(active ? { active, starts_at: new Date().toISOString(), last_polled_at: null } : { active })
      .eq("id", id),
  );
}

export async function deleteAutomation(id: string) {
  check(await db().from("automations").delete().eq("id", id));
}

async function accountToken(accountId: string): Promise<string> {
  const row = check(
    await db().from("accounts").select("access_token_enc").eq("id", accountId).single<{ access_token_enc: string }>(),
  );
  if (!row) throw new Error("Conta não encontrada.");
  return decryptSecret(row.access_token_enc);
}

/** Posts recentes de uma conta, para escolher no formulário. */
export async function listAccountMedia(accountId: string, igUserId: string): Promise<InstagramMedia[]> {
  return listMedia(await accountToken(accountId), igUserId, 24);
}

export type Contact = {
  id: string;
  accountUsername: string | null;
  username: string | null;
  firstSeenAt: Date;
  lastSeenAt: Date;
  interactions: number;
  dmSentCount: number;
  lastCommentText: string | null;
  lastAutomationName: string | null;
};

export async function listContacts(limit = 200): Promise<Contact[]> {
  const rows = check(
    await db()
      .from("contacts")
      .select(
        "id, username, first_seen_at, last_seen_at, interactions, dm_sent_count, last_comment_text, accounts(username), automations(name)",
      )
      .order("last_seen_at", { ascending: false })
      .limit(limit)
      .returns<
        {
          id: string;
          username: string | null;
          first_seen_at: string;
          last_seen_at: string;
          interactions: number;
          dm_sent_count: number;
          last_comment_text: string | null;
          accounts: { username: string } | null;
          automations: { name: string } | null;
        }[]
      >(),
  );
  return (rows ?? []).map((r) => ({
    id: r.id,
    accountUsername: r.accounts?.username ?? null,
    username: r.username,
    firstSeenAt: new Date(r.first_seen_at),
    lastSeenAt: new Date(r.last_seen_at),
    interactions: r.interactions,
    dmSentCount: r.dm_sent_count,
    lastCommentText: r.last_comment_text,
    lastAutomationName: r.automations?.name ?? null,
  }));
}

export type Gate = {
  id: string;
  commenterUsername: string | null;
  status: "waiting_reply" | "waiting_follow" | "delivered" | "expired";
  checks: number;
  lastUserMessageAt: Date | null;
  lastCheckedAt: Date | null;
  deliveredAt: Date | null;
  lastError: string | null;
  createdAt: Date;
};

/** Pessoas no portão de seguidor de um gatilho. */
export async function listGates(automationId: string, limit = 100): Promise<Gate[]> {
  const rows = check(
    await db()
      .from("follow_gates")
      .select("id, commenter_username, status, checks, last_user_message_at, last_checked_at, delivered_at, last_error, created_at")
      .eq("automation_id", automationId)
      .order("updated_at", { ascending: false })
      .limit(limit),
  );
  return (rows ?? []).map((r) => ({
    id: r.id,
    commenterUsername: r.commenter_username,
    status: r.status,
    checks: r.checks,
    lastUserMessageAt: toDate(r.last_user_message_at),
    lastCheckedAt: toDate(r.last_checked_at),
    deliveredAt: toDate(r.delivered_at),
    lastError: r.last_error,
    createdAt: new Date(r.created_at),
  }));
}
