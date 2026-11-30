import "server-only";
import { db } from "./db";
import { decryptSecret } from "./crypto";
import { listComments, replyToComment, sendPrivateReply, type InstagramComment } from "./instagram";
import { findKeyword, renderTemplate } from "./matching";

/*
  Motor dos gatilhos (Fase 1). Roda a cada minuto (pg_cron → /api/cron/run-automations):
  1. pega os gatilhos ativos e trava cada um para não rodar em dobro;
  2. lê os comentários novos do post (do mais novo para o mais velho, até onde já tinha lido);
  3. para cada comentário que bate com uma palavra-chave: "reserva" o comentário no banco
     (comment_id é único, então nunca processa duas vezes), manda o direct e a resposta pública;
  4. registra o contato.
*/

const DAY = 24 * 60 * 60 * 1000;
/** A Meta aceita resposta privada até 7 dias depois do comentário. */
const PRIVATE_REPLY_WINDOW = 7 * DAY;
/** 750 respostas privadas por hora por conta ≈ 12 por minuto. */
const MAX_DMS_PER_ACCOUNT_PER_RUN = 12;
/** Releitura de segurança: volta 15 minutos antes da última leitura. */
const OVERLAP_MS = 15 * 60 * 1000;
/** No máximo 4 páginas (200 comentários) por gatilho a cada execução. */
const MAX_PAGES = 4;
const LOCK_MS = 55 * 1000;

type AutomationRow = {
  id: string;
  account_id: string;
  media_id: string;
  keywords: string[];
  dm_text: string;
  link_url: string | null;
  public_reply_text: string | null;
  starts_at: string;
  last_polled_at: string | null;
  accounts: { id: string; ig_user_id: string; username: string; access_token_enc: string; status: string } | null;
};

export type EngineReport = {
  startedAt: string;
  automations: number;
  skippedLocked: number;
  matched: number;
  sent: number;
  failed: number;
  duplicates: number;
  errors: { automationId: string; error: string }[];
};

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Roda todos os gatilhos ativos, ou só um (botão "Verificar agora"). */
export async function runAutomations(options: { automationId?: string } = {}): Promise<EngineReport> {
  const report: EngineReport = {
    startedAt: new Date().toISOString(),
    automations: 0,
    skippedLocked: 0,
    matched: 0,
    sent: 0,
    failed: 0,
    duplicates: 0,
    errors: [],
  };

  let query = db()
    .from("automations")
    .select(
      "id, account_id, media_id, keywords, dm_text, link_url, public_reply_text, starts_at, last_polled_at, accounts(id, ig_user_id, username, access_token_enc, status)",
    )
    .eq("active", true);
  if (options.automationId) query = query.eq("id", options.automationId);
  const { data, error } = await query.returns<AutomationRow[]>();
  if (error) throw new Error(`Supabase: ${error.message}`);

  const tokens = new Map<string, string>();
  const dmBudget = new Map<string, number>();

  for (const automation of data ?? []) {
    const account = automation.accounts;
    if (!account || account.status === "expired") continue;
    report.automations++;

    if (!(await acquireLock(automation.id))) {
      report.skippedLocked++;
      continue;
    }

    try {
      if (!tokens.has(account.id)) tokens.set(account.id, decryptSecret(account.access_token_enc));
      const token = tokens.get(account.id)!;
      if (!dmBudget.has(account.id)) dmBudget.set(account.id, MAX_DMS_PER_ACCOUNT_PER_RUN);

      const pollStartedAt = new Date();
      const comments = await fetchNewComments(token, automation);
      const candidates = comments
        .filter((c) => c.fromId !== account.ig_user_id && c.username !== account.username)
        .map((c) => ({ comment: c, keyword: findKeyword(c.text, automation.keywords) }))
        .filter((c): c is { comment: InstagramComment; keyword: string } => c.keyword !== null)
        // processa do mais antigo para o mais novo
        .reverse();

      let budgetExhausted = false;
      for (const { comment, keyword } of candidates) {
        if ((dmBudget.get(account.id) ?? 0) <= 0) {
          budgetExhausted = true;
          break;
        }
        const outcome = await processComment({ token, automation, igUserId: account.ig_user_id, comment, keyword });
        if (outcome === "already") continue;
        report.matched++;
        if (outcome === "sent") {
          report.sent++;
          dmBudget.set(account.id, (dmBudget.get(account.id) ?? 0) - 1);
        } else if (outcome === "duplicate") report.duplicates++;
        else if (outcome === "failed") report.failed++;
      }

      // Se parou pelo limite por minuto, não avança a leitura: o resto sai na próxima execução.
      await db()
        .from("automations")
        .update({
          ...(budgetExhausted ? {} : { last_polled_at: pollStartedAt.toISOString() }),
          last_error: null,
          locked_until: null,
        })
        .eq("id", automation.id);
    } catch (err) {
      const message = errorMessage(err);
      report.errors.push({ automationId: automation.id, error: message });
      await db().from("automations").update({ last_error: message, locked_until: null }).eq("id", automation.id);
    }
  }

  return report;
}

async function acquireLock(automationId: string): Promise<boolean> {
  const now = new Date();
  const { data, error } = await db()
    .from("automations")
    .update({ locked_until: new Date(now.getTime() + LOCK_MS).toISOString() })
    .eq("id", automationId)
    .or(`locked_until.is.null,locked_until.lt.${now.toISOString()}`)
    .select("id");
  if (error) throw new Error(`Supabase: ${error.message}`);
  return (data ?? []).length > 0;
}

/** Comentários feitos depois do início do gatilho e depois da última leitura (com folga de 15 min). */
async function fetchNewComments(token: string, automation: AutomationRow): Promise<InstagramComment[]> {
  const startsAt = new Date(automation.starts_at).getTime();
  const lastPolled = automation.last_polled_at ? new Date(automation.last_polled_at).getTime() - OVERLAP_MS : 0;
  const cutoff = Math.max(startsAt, lastPolled, Date.now() - PRIVATE_REPLY_WINDOW);

  const result: InstagramComment[] = [];
  let after: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const { comments, next } = await listComments(token, automation.media_id, after);
    let reachedOld = false;
    for (const comment of comments) {
      if (new Date(comment.timestamp).getTime() < cutoff) {
        reachedOld = true;
        break;
      }
      result.push(comment);
    }
    if (reachedOld || !next) break;
    after = next;
  }
  return result;
}

type Outcome = "already" | "sent" | "failed" | "duplicate" | "old";

async function processComment(input: {
  token: string;
  automation: AutomationRow;
  igUserId: string;
  comment: InstagramComment;
  keyword: string;
}): Promise<Outcome> {
  const { token, automation, igUserId, comment, keyword } = input;

  // 1. Reserva o comentário. Se já existe, outra execução cuidou dele.
  const { data: claimed, error: claimError } = await db()
    .from("automation_runs")
    .upsert(
      {
        automation_id: automation.id,
        account_id: automation.account_id,
        comment_id: comment.id,
        media_id: automation.media_id,
        commenter_id: comment.fromId,
        commenter_username: comment.username,
        comment_text: comment.text,
        commented_at: comment.timestamp || null,
        keyword,
      },
      { onConflict: "comment_id", ignoreDuplicates: true },
    )
    .select("id");
  if (claimError) throw new Error(`Supabase: ${claimError.message}`);
  const runId = claimed?.[0]?.id as string | undefined;
  if (!runId) return "already";

  const finish = (fields: Record<string, unknown>) => db().from("automation_runs").update(fields).eq("id", runId);

  // 2. Fora da janela de 7 dias da Meta.
  if (comment.timestamp && Date.now() - new Date(comment.timestamp).getTime() > PRIVATE_REPLY_WINDOW) {
    await finish({ dm_status: "skipped_old", reply_status: "skipped" });
    return "old";
  }

  // 3. Um direct por pessoa por gatilho.
  if (comment.fromId) {
    const { count } = await db()
      .from("automation_runs")
      .select("id", { count: "exact", head: true })
      .eq("automation_id", automation.id)
      .eq("commenter_id", comment.fromId)
      .eq("dm_status", "sent");
    if ((count ?? 0) > 0) {
      await finish({ dm_status: "skipped_duplicate", reply_status: "skipped" });
      await recordContact(automation, comment, false);
      return "duplicate";
    }
  }

  // 4. Direct (resposta privada).
  const vars = { username: comment.username, link: automation.link_url };
  let dmSent = false;
  try {
    const dm = await sendPrivateReply(token, igUserId, comment.id, renderTemplate(automation.dm_text, vars));
    dmSent = true;
    await finish({ dm_status: "sent", dm_message_id: dm.messageId, dm_error: null });
  } catch (err) {
    await finish({ dm_status: "failed", dm_error: errorMessage(err), reply_status: "skipped" });
  }

  // 5. Resposta pública (só se o direct saiu).
  if (dmSent) {
    if (automation.public_reply_text) {
      try {
        const reply = await replyToComment(token, comment.id, renderTemplate(automation.public_reply_text, vars));
        await finish({ reply_status: "sent", reply_id: reply.id, reply_error: null });
      } catch (err) {
        await finish({ reply_status: "failed", reply_error: errorMessage(err) });
      }
    } else {
      await finish({ reply_status: "skipped" });
    }
  }

  await recordContact(automation, comment, dmSent);
  return dmSent ? "sent" : "failed";
}

async function recordContact(automation: AutomationRow, comment: InstagramComment, dmSent: boolean) {
  if (!comment.fromId) return;
  await db().rpc("record_contact", {
    p_account_id: automation.account_id,
    p_ig_scoped_id: comment.fromId,
    p_username: comment.username,
    p_automation_id: automation.id,
    p_comment_text: comment.text,
    p_dm_sent: dmSent,
  });
}
