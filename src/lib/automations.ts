import "server-only";
import { accountAccess, ownedAccountIds, ownsAccount } from "./accounts";
import { db } from "./db";
import { remember } from "./memory";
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

/** Uma linha da lista de fluxos: só o que a lista mostra, sem as mensagens. */
export type FlowSummary = Pick<
  Automation,
  "id" | "accountId" | "name" | "template" | "mediaPermalink" | "mediaThumbnailUrl" | "mediaType" | "keywords" | "active"
> & { matched: number; sent: number; failed: number };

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

type Counted = { count: number }[];

/** Fluxos destas contas, do mais novo para o mais velho. Quem conta os comentários e os directs é o banco. */
export async function listAutomations(accountIds: string[], options: { archived?: boolean } = {}): Promise<FlowSummary[]> {
  const archived = Boolean(options.archived);
  return remember(`fluxos ${accountIds} ${archived}`, ["automations", "automation_runs"], async () => {
    const query = db()
      .from("automations")
      .select(
        "id, account_id, name, template, media_permalink, media_thumbnail_url, media_type, keywords, active, " +
          "matched:automation_runs(count), sent:automation_runs(count), failed:automation_runs(count)",
      )
      .in("account_id", accountIds)
      .eq("sent.dm_status", "sent")
      .eq("failed.dm_status", "failed")
      .order("created_at", { ascending: false });
    const rows = check(
      await (archived ? query.not("archived_at", "is", null) : query.is("archived_at", null)).returns<
        (Pick<
          AutomationRow,
          "id" | "account_id" | "name" | "template" | "media_permalink" | "media_thumbnail_url" | "media_type" | "keywords" | "active"
        > & { matched: Counted; sent: Counted; failed: Counted })[]
      >(),
    );
    return (rows ?? []).map((row) => ({
      id: row.id,
      accountId: row.account_id,
      name: row.name,
      template: row.template,
      mediaPermalink: row.media_permalink,
      mediaThumbnailUrl: row.media_thumbnail_url,
      mediaType: row.media_type,
      keywords: row.keywords,
      active: row.active,
      matched: row.matched[0]?.count ?? 0,
      sent: row.sent[0]?.count ?? 0,
      failed: row.failed[0]?.count ?? 0,
    }));
  });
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
      : await getMedia((await accountAccess(input.accountId)).token, input.mediaId);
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

/** Quantos fluxos ativos (não arquivados) e arquivados estas contas têm. */
export async function countAutomations(accountIds: string[]) {
  return remember(`contagem de fluxos ${accountIds}`, ["automations"], async () => {
    const all = () => db().from("automations").select("id", { count: "exact", head: true }).in("account_id", accountIds);
    const [active, archived] = await Promise.all([all().is("archived_at", null), all().not("archived_at", "is", null)]);
    check(active);
    check(archived);
    return { active: active.count ?? 0, archived: archived.count ?? 0 };
  });
}

/** Edita um fluxo. Trocar de post copia de novo os dados do post da Meta. */
export async function updateAutomation(id: string, input: NewAutomation) {
  const ids = await ownedAccountIds();
  const current = check(
    await db().from("automations").select("media_id").eq("id", id).in("account_id", ids).single<{ media_id: string }>(),
  );
  let mediaFields = {};
  if (current && current.media_id !== input.mediaId && input.mediaId !== STORY_MEDIA_ID) {
    const media = await getMedia((await accountAccess(input.accountId)).token, input.mediaId);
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

/** Uma página de posts de uma conta (janela "Ver mais posts"). */
export async function listAccountMediaPage(accountId: string, after?: string) {
  const { token, igUserId } = await accountAccess(accountId);
  return listMediaPage(token, igUserId, 24, after);
}

/** Posts recentes de uma conta, para escolher no formulário. */
export async function listAccountMedia(accountId: string): Promise<InstagramMedia[]> {
  const { token, igUserId } = await accountAccess(accountId);
  return listMedia(token, igUserId, 24);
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

/** Quem interagiu com os fluxos destas contas, começando por quem apareceu por último. */
export async function listContacts(accountIds: string[], limit = 200): Promise<Contact[]> {
  return remember(`contatos ${accountIds} ${limit}`, ["contacts", "automations"], async () => {
    const rows = check(
      await db()
        .from("contacts")
        .select(
          "id, username, first_seen_at, last_seen_at, interactions, dm_sent_count, last_comment_text, accounts(username), automations(name)",
        )
        .in("account_id", accountIds)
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
  });
}

/** Quantas pessoas já interagiram com os fluxos destas contas. */
export async function countContacts(accountIds: string[]): Promise<number> {
  const result = await db().from("contacts").select("id", { count: "exact", head: true }).in("account_id", accountIds);
  check(result);
  return result.count ?? 0;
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
