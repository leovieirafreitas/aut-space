import "server-only";
import { db } from "./db";
import { decryptSecret } from "./crypto";
import {
  getFollowStatus,
  listComments,
  listRecentConversations,
  replyToComment,
  sendMessage,
  sendPrivateReply,
  type InstagramComment,
} from "./instagram";
import { findKeyword, renderTemplate } from "./matching";

/*
  Motor dos gatilhos (Fase 1). Roda a cada 10 segundos (pg_cron → /api/cron/run-automations):
  1. pega os gatilhos ativos e trava cada um para não rodar em dobro;
  2. lê os comentários novos do post (do mais novo para o mais velho, até onde já tinha lido);
  3. para cada comentário que bate com uma palavra-chave: "reserva" o comentário no banco
     (comment_id é único, então nunca processa duas vezes), manda o direct e a resposta pública;
  4. registra o contato.

  Portão de seguidor (modelos follow_gate e gift_followers):
  - no comentário, confere se a pessoa segue a conta: segue → manda o link; não segue → manda o pedido
    para seguir e responder no direct, e abre um "portão" para ela;
  - a cada minuto, olha as conversas do direct: quem respondeu abre 24h de conversa (regra da Meta).
    Nessa janela, confere se já segue e manda o link assim que seguir. A cada resposta sem seguir, um lembrete.
*/

const DAY = 24 * 60 * 60 * 1000;
/** A Meta aceita resposta privada até 7 dias depois do comentário. */
const PRIVATE_REPLY_WINDOW = 7 * DAY;
/** A Meta aceita 750 respostas privadas por hora por conta: usamos no máximo 700 na última hora. */
const MAX_PRIVATE_REPLIES_PER_HOUR = 700;
/** Teto por rodada, para cada rodada de 10 s terminar rápido. */
const MAX_DMS_PER_ACCOUNT_PER_RUN = 20;
/** Releitura de segurança: volta 15 minutos antes da última leitura. */
const OVERLAP_MS = 15 * 60 * 1000;
/** No máximo 4 páginas (200 comentários) por gatilho a cada execução. */
const MAX_PAGES = 4;
const LOCK_MS = 55 * 1000;
/** Janela de conversa da Meta depois da última mensagem da pessoa (com 5 min de folga). */
const MESSAGING_WINDOW = DAY - 5 * 60 * 1000;
/** Portão aberto há mais de 7 dias sem seguir é encerrado. */
const GATE_TTL = 7 * DAY;

const GATE_TEMPLATES = new Set(["follow_gate", "gift_followers"]);
/** Botão de resposta rápida do portão. Tocar nele vira uma mensagem da pessoa na conversa. */
export const GATE_BUTTON = "Já segui ✅";
const GATE_BUTTON_FALLBACK = '\n\nDepois de seguir, me responde "Já segui" aqui 👇';
const isGate = (template: string) => GATE_TEMPLATES.has(template);

type AutomationRow = {
  id: string;
  account_id: string;
  media_id: string;
  keywords: string[];
  template: string;
  dm_text: string;
  link_url: string | null;
  public_reply_text: string | null;
  gate_text: string | null;
  nudge_text: string | null;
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
  /** Pessoas que receberam o pedido para seguir. */
  gated: number;
  /** Links liberados depois que a pessoa seguiu (pelo direct). */
  gateDelivered: number;
  /** Lembretes enviados para quem respondeu sem seguir. */
  gateNudged: number;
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
    gated: 0,
    gateDelivered: 0,
    gateNudged: 0,
    errors: [],
  };

  let query = db()
    .from("automations")
    .select(
      "id, account_id, media_id, template, keywords, dm_text, link_url, public_reply_text, gate_text, nudge_text, starts_at, last_polled_at, accounts(id, ig_user_id, username, access_token_enc, status)",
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
      if (!dmBudget.has(account.id)) dmBudget.set(account.id, await privateReplyBudget(account.id));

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
        if (outcome === "sent" || outcome === "gated") {
          if (outcome === "sent") report.sent++;
          else report.gated++;
          dmBudget.set(account.id, (dmBudget.get(account.id) ?? 0) - 1);
        } else if (outcome === "duplicate") report.duplicates++;
        else if (outcome === "failed") report.failed++;
      }

      // Se parou pelo limite, não avança a leitura: o resto sai na próxima execução.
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

  try {
    await runFollowGates(report, tokens, options.automationId);
  } catch (err) {
    report.errors.push({ automationId: options.automationId ?? "portao", error: errorMessage(err) });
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

type Outcome = "already" | "sent" | "gated" | "failed" | "duplicate" | "old";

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

  if (isGate(automation.template)) {
    return processGateComment({ token, automation, igUserId, comment, finish });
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

type Finish = (fields: Record<string, unknown>) => PromiseLike<unknown>;

/** Comentário num gatilho com portão: segue → link; não segue → pedido para seguir e abre o portão. */
async function processGateComment(input: {
  token: string;
  automation: AutomationRow;
  igUserId: string;
  comment: InstagramComment;
  finish: Finish;
}): Promise<Outcome> {
  const { token, automation, igUserId, comment, finish } = input;
  if (!comment.fromId) {
    await finish({ dm_status: "failed", dm_error: "Comentário sem o ID de quem comentou.", reply_status: "skipped" });
    return "failed";
  }

  const { data: gate } = await db()
    .from("follow_gates")
    .select("id, status")
    .eq("automation_id", automation.id)
    .eq("commenter_id", comment.fromId)
    .maybeSingle<{ id: string; status: string }>();

  if (gate?.status === "delivered") {
    await finish({ dm_status: "skipped_duplicate", reply_status: "skipped" });
    await recordContact(automation, comment, false);
    return "duplicate";
  }

  const vars = { username: comment.username, link: automation.link_url };
  let follows: boolean | null;
  try {
    follows = await getFollowStatus(token, comment.fromId);
  } catch (err) {
    await finish({ dm_status: "failed", dm_error: `Conferir se segue: ${errorMessage(err)}`, reply_status: "skipped" });
    return "failed";
  }

  // Já tem portão aberto e ainda não segue: não manda outro pedido (nada de spam).
  if (gate && !follows) {
    await finish({ dm_status: "skipped_duplicate", reply_status: "skipped" });
    await recordContact(automation, comment, false);
    return "duplicate";
  }

  let messageId: string | null = null;
  try {
    if (follows) {
      messageId = (await sendPrivateReply(token, igUserId, comment.id, renderTemplate(automation.dm_text, vars))).messageId;
    } else {
      const gateText = renderTemplate(automation.gate_text ?? automation.dm_text, vars);
      try {
        // Tenta com o botão "Já segui ✅"; se a Meta não aceitar botão na resposta privada, vai só texto.
        messageId = (await sendPrivateReply(token, igUserId, comment.id, gateText, [GATE_BUTTON])).messageId;
      } catch {
        messageId = (await sendPrivateReply(token, igUserId, comment.id, gateText + GATE_BUTTON_FALLBACK)).messageId;
      }
    }
  } catch (err) {
    await finish({ dm_status: "failed", dm_error: errorMessage(err), reply_status: "skipped" });
    await recordContact(automation, comment, false);
    return "failed";
  }

  const now = new Date().toISOString();
  await finish({ dm_status: follows ? "sent" : "gated", dm_message_id: messageId, dm_error: null });
  await db()
    .from("follow_gates")
    .upsert(
      {
        automation_id: automation.id,
        account_id: automation.account_id,
        commenter_id: comment.fromId,
        commenter_username: comment.username,
        comment_id: comment.id,
        status: follows ? "delivered" : "waiting_reply",
        ...(follows ? { delivered_at: now, delivered_message_id: messageId } : {}),
        last_checked_at: now,
      },
      { onConflict: "automation_id,commenter_id" },
    );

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

  await recordContact(automation, comment, Boolean(follows));
  return follows ? "sent" : "gated";
}

type GateRow = {
  id: string;
  automation_id: string;
  account_id: string;
  commenter_id: string;
  commenter_username: string | null;
  status: string;
  last_user_message_id: string | null;
  last_user_message_at: string | null;
  nudged_message_id: string | null;
  checks: number;
  created_at: string;
  automations: { dm_text: string; nudge_text: string | null; link_url: string | null; active: boolean } | null;
  accounts: { ig_user_id: string; access_token_enc: string; status: string } | null;
};

/**
 * Portões abertos: lê as conversas recentes do direct de cada conta, registra quem respondeu
 * e, dentro das 24h da Meta, confere se já segue. Segue → manda o link. Não segue → lembrete
 * (um por resposta da pessoa).
 */
async function runFollowGates(report: EngineReport, tokens: Map<string, string>, automationId?: string) {
  const now = Date.now();

  // Portões velhos demais são encerrados.
  await db()
    .from("follow_gates")
    .update({ status: "expired" })
    .in("status", ["waiting_reply", "waiting_follow"])
    .lt("created_at", new Date(now - GATE_TTL).toISOString());

  let query = db()
    .from("follow_gates")
    .select(
      "id, automation_id, account_id, commenter_id, commenter_username, status, last_user_message_id, last_user_message_at, nudged_message_id, checks, created_at, automations(dm_text, nudge_text, link_url, active), accounts(ig_user_id, access_token_enc, status)",
    )
    .in("status", ["waiting_reply", "waiting_follow"]);
  if (automationId) query = query.eq("automation_id", automationId);
  const { data, error } = await query.returns<GateRow[]>();
  if (error) throw new Error(`Supabase: ${error.message}`);

  const byAccount = new Map<string, GateRow[]>();
  for (const gate of data ?? []) {
    if (!gate.accounts || gate.accounts.status === "expired" || !gate.automations?.active) continue;
    byAccount.set(gate.account_id, [...(byAccount.get(gate.account_id) ?? []), gate]);
  }

  for (const [accountId, gates] of byAccount) {
    const account = gates[0].accounts!;
    if (!tokens.has(accountId)) tokens.set(accountId, decryptSecret(account.access_token_enc));
    const token = tokens.get(accountId)!;

    // Última mensagem de cada pessoa nas conversas recentes.
    const conversations = await listRecentConversations(token, account.ig_user_id, 50);
    const lastFromPerson = new Map<string, { id: string; createdTime: string }>();
    for (const conversation of conversations) {
      for (const message of conversation.messages) {
        if (!message.fromId || message.fromId === account.ig_user_id) continue;
        if (!lastFromPerson.has(message.fromId)) lastFromPerson.set(message.fromId, message);
      }
    }

    for (const gate of gates) {
      // Trava a pessoa enquanto cuida dela: duas rodadas ao mesmo tempo nunca mandam a mesma mensagem.
      if (!(await claimGate(gate.id))) continue;
      try {
        const update: Record<string, unknown> = { locked_until: null };
        let lastMessageId = gate.last_user_message_id;
        let lastMessageAt = gate.last_user_message_at ? new Date(gate.last_user_message_at).getTime() : 0;

        const latest = lastFromPerson.get(gate.commenter_id);
        const latestAt = latest ? new Date(latest.createdTime).getTime() : 0;
        if (latest && latest.id !== gate.last_user_message_id && latestAt >= new Date(gate.created_at).getTime() - 60_000) {
          lastMessageId = latest.id;
          lastMessageAt = latestAt;
          update.last_user_message_id = latest.id;
          update.last_user_message_at = new Date(latestAt).toISOString();
        }

        // Sem resposta dela ainda (ou janela de 24h fechada): a Meta não deixa mandar nada.
        if (!lastMessageId || now - lastMessageAt > MESSAGING_WINDOW) {
          await db().from("follow_gates").update(update).eq("id", gate.id);
          continue;
        }

        const follows = await getFollowStatus(token, gate.commenter_id);
        update.checks = gate.checks + 1;
        update.last_checked_at = new Date().toISOString();
        const vars = { username: gate.commenter_username, link: gate.automations!.link_url };

        if (follows) {
          const sent = await deliverLink(token, account.ig_user_id, gate.commenter_id, gate.automations!.dm_text, vars);
          Object.assign(update, {
            status: "delivered",
            delivered_at: new Date().toISOString(),
            delivered_message_id: sent.messageId,
            last_error: null,
          });
          report.gateDelivered++;
          await db().rpc("record_contact", {
            p_account_id: accountId,
            p_ig_scoped_id: gate.commenter_id,
            p_username: gate.commenter_username,
            p_automation_id: gate.automation_id,
            p_comment_text: null,
            p_dm_sent: true,
          });
        } else {
          update.status = "waiting_follow";
          // Um lembrete para cada resposta nova dela, nunca dois para a mesma.
          if (gate.automations!.nudge_text && lastMessageId !== gate.nudged_message_id) {
            await sendMessage(token, account.ig_user_id, gate.commenter_id, renderTemplate(gate.automations!.nudge_text, vars), {
              buttons: [GATE_BUTTON],
            });
            update.nudged_message_id = lastMessageId;
            report.gateNudged++;
          }
        }
        await db().from("follow_gates").update(update).eq("id", gate.id);
      } catch (err) {
        await db().from("follow_gates").update({ last_error: errorMessage(err), locked_until: null }).eq("id", gate.id);
        report.errors.push({ automationId: gate.automation_id, error: `Portão @${gate.commenter_username}: ${errorMessage(err)}` });
      }
    }
  }
}

/** Manda o link liberado: cartão com botão "Abrir o link" e, se a Meta não aceitar, texto com o link. */
async function deliverLink(
  token: string,
  igUserId: string,
  recipientId: string,
  template: string,
  vars: { username: string | null; link: string | null },
) {
  if (vars.link) {
    try {
      const text = renderTemplate(template, { ...vars, link: "" }) || "Aqui está o seu link 👇";
      return await sendMessage(token, igUserId, recipientId, text, { link: { title: "Abrir o link", url: vars.link } });
    } catch {
      // segue para o texto simples
    }
  }
  return sendMessage(token, igUserId, recipientId, renderTemplate(template, vars));
}

async function claimGate(gateId: string): Promise<boolean> {
  const now = new Date();
  const { data, error } = await db()
    .from("follow_gates")
    .update({ locked_until: new Date(now.getTime() + 30_000).toISOString() })
    .eq("id", gateId)
    .or(`locked_until.is.null,locked_until.lt.${now.toISOString()}`)
    .select("id");
  if (error) throw new Error(`Supabase: ${error.message}`);
  return (data ?? []).length > 0;
}

/** Quantas respostas privadas a conta ainda pode mandar agora (janela móvel de 1 hora). */
async function privateReplyBudget(accountId: string): Promise<number> {
  const { count, error } = await db()
    .from("automation_runs")
    .select("id", { count: "exact", head: true })
    .eq("account_id", accountId)
    .in("dm_status", ["sent", "gated", "failed"])
    .gt("updated_at", new Date(Date.now() - 60 * 60 * 1000).toISOString());
  if (error) throw new Error(`Supabase: ${error.message}`);
  return Math.max(0, Math.min(MAX_DMS_PER_ACCOUNT_PER_RUN, MAX_PRIVATE_REPLIES_PER_HOUR - (count ?? 0)));
}
