import "server-only";
import { db } from "./db";
import { ownedAccountIds, ownsAccount } from "./owner";
import { decryptSecret } from "./crypto";
import { STORY_MEDIA_ID } from "./templates";
import { getMedia, listMedia, listMediaPage, type InstagramMedia } from "./instagram";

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
  buttons: LinkButtonInput[];
  followupText: string | null;
  followupButtons: LinkButtonInput[];
  followupLabel: string | null;
  active: boolean;
  archivedAt: Date | null;
  startsAt: Date;
  lastPolledAt: Date | null;
  lastError: string | null;
  createdAt: Date;
};

export type LinkButtonInput = { label: string; url: string };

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
  buttons: LinkButtonInput[] | null;
  followup_text: string | null;
  followup_buttons: LinkButtonInput[] | null;
  followup_label: string | null;
  active: boolean;
  archived_at: string | null;
  starts_at: string;
  last_polled_at: string | null;
  last_error: string | null;
  created_at: string;
  accounts: { username: string } | null;
};

const COLUMNS =
  "id, account_id, name, template, media_id, media_permalink, media_caption, media_thumbnail_url, media_type, keywords, dm_text, link_url, public_reply_text, gate_text, nudge_text, buttons, followup_text, followup_buttons, followup_label, active, archived_at, starts_at, last_polled_at, last_error, created_at, accounts(username)";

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
    buttons: row.buttons?.length ? row.buttons : row.link_url ? [{ label: "Abrir o link", url: row.link_url }] : [],
    followupText: row.followup_text,
    followupButtons: row.followup_buttons ?? [],
    followupLabel: row.followup_label,
    active: row.active,
    archivedAt: toDate(row.archived_at),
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

export async function listAutomations(
  options: { archived?: boolean } = {},
): Promise<(Automation & { stats: AutomationStats })[]> {
  const ids = await ownedAccountIds();
  let query = db().from("automations").select(COLUMNS).in("account_id", ids).order("created_at", { ascending: false });
  query = options.archived ? query.not("archived_at", "is", null) : query.is("archived_at", null);
  const rows = check(await query.returns<AutomationRow[]>());
  const runs = check(
    await db().from("automation_runs").select("automation_id, dm_status").in("account_id", ids).returns<{ automation_id: string; dm_status: string }[]>(),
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
  const ids = await ownedAccountIds();
  const row = check(
    await db().from("automations").select(COLUMNS).eq("id", id).in("account_id", ids).maybeSingle().returns<AutomationRow | null>(),
  );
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
      .in("account_id", await ownedAccountIds())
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
  buttons: LinkButtonInput[];
  followupText: string | null;
  followupButtons: LinkButtonInput[];
  followupLabel: string | null;
};

/** Cria o gatilho já com os dados do post (miniatura, legenda, link) copiados da Meta. */
export async function createAutomation(input: NewAutomation): Promise<string> {
  if (!(await ownsAccount(input.accountId))) throw new Error("Conta não encontrada.");
  // Fluxo de story não tem post: nada para buscar na Meta.
  const media =
    input.mediaId === STORY_MEDIA_ID
      ? { id: STORY_MEDIA_ID, permalink: null, caption: null, thumbnailUrl: null, mediaUrl: null, mediaType: "STORY" }
      : await getMedia(await accountToken(input.accountId), input.mediaId);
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
        buttons: input.buttons,
        followup_text: input.followupText,
        followup_buttons: input.followupButtons,
        followup_label: input.followupLabel,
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
      .eq("id", id)
      .in("account_id", await ownedAccountIds()),
  );
}

/** Quantos fluxos ativos (não arquivados) e arquivados existem. */
export async function countAutomations() {
  const ids = await ownedAccountIds();
  const [active, archived] = await Promise.all([
    db().from("automations").select("id", { count: "exact", head: true }).in("account_id", ids).is("archived_at", null),
    db().from("automations").select("id", { count: "exact", head: true }).in("account_id", ids).not("archived_at", "is", null),
  ]);
  return { active: active.count ?? 0, archived: archived.count ?? 0 };
}

/** Edita um fluxo. Trocar de post copia de novo os dados do post da Meta. */
export async function updateAutomation(id: string, input: NewAutomation) {
  const ids = await ownedAccountIds();
  const current = check(
    await db().from("automations").select("media_id").eq("id", id).in("account_id", ids).single<{ media_id: string }>(),
  );
  let mediaFields = {};
  if (current && current.media_id !== input.mediaId && input.mediaId !== STORY_MEDIA_ID) {
    const media = await getMedia(await accountToken(input.accountId), input.mediaId);
    mediaFields = {
      media_id: media.id,
      media_permalink: media.permalink,
      media_caption: media.caption,
      media_thumbnail_url: media.thumbnailUrl ?? media.mediaUrl,
      media_type: media.mediaType,
      // Post novo: só valem comentários de agora em diante.
      starts_at: new Date().toISOString(),
      last_polled_at: null,
    };
  }
  check(
    await db()
      .from("automations")
      .update({
        ...mediaFields,
        name: input.name,
        keywords: input.keywords,
        dm_text: input.dmText,
        link_url: input.linkUrl,
        public_reply_text: input.publicReplyText,
        gate_text: input.gateText,
        nudge_text: input.nudgeText,
        buttons: input.buttons,
        followup_text: input.followupText,
        followup_buttons: input.followupButtons,
        followup_label: input.followupLabel,
      })
      .eq("id", id)
      .in("account_id", ids),
  );
}

/** Arquiva (para de rodar e some da lista) ou tira do arquivo (volta pausado). */
export async function setAutomationArchived(id: string, archived: boolean) {
  check(
    await db()
      .from("automations")
      .update(archived ? { archived_at: new Date().toISOString(), active: false } : { archived_at: null })
      .eq("id", id)
      .in("account_id", await ownedAccountIds()),
  );
}

export async function deleteAutomation(id: string) {
  check(await db().from("automations").delete().eq("id", id).in("account_id", await ownedAccountIds()));
}

async function accountToken(accountId: string): Promise<string> {
  if (!(await ownsAccount(accountId))) throw new Error("Conta não encontrada.");
  const row = check(
    await db().from("accounts").select("access_token_enc").eq("id", accountId).single<{ access_token_enc: string }>(),
  );
  if (!row) throw new Error("Conta não encontrada.");
  return decryptSecret(row.access_token_enc);
}

/** Uma página de posts de uma conta (janela "Ver mais posts"). */
export async function listAccountMediaPage(accountId: string, after?: string) {
  const row = check(
    await db().from("accounts").select("ig_user_id").eq("id", accountId).single<{ ig_user_id: string }>(),
  );
  if (!row) throw new Error("Conta não encontrada.");
  return listMediaPage(await accountToken(accountId), row.ig_user_id, 24, after);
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
      .in("account_id", await ownedAccountIds())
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
      .in("account_id", await ownedAccountIds())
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
