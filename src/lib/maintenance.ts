import "server-only";
import { deleteRemovedAccounts, syncAccounts } from "./accounts";
import { cleanupStorage } from "./agenda";
import { decryptSecret } from "./crypto";
import { db } from "./db";
import { expireOldWaits, metaPace } from "./engine";
import { refreshDashboards } from "./insights";
import { turnOnNotices } from "./instagram";

/*
  Cuidados de rotina. Vão de carona na chamada que o banco faz de minuto em minuto (run-automations):
  - a cada hora, encerra os portões com mais de 7 dias, apaga as contas removidas cujo prazo acabou, confere se os
    avisos na hora continuam ligados na Meta e religa. Ela desliga os do direct quando o servidor fica cerca de 1 hora
    sem responder;
  - uma vez por dia, a partir das 6h de Brasília, confere o acesso de cada conta, atualiza a tela Dados
    e limpa o armazenamento.
*/

const HOUR = 60 * 60_000;
/** 6h de Brasília. */
const DAILY_AT_UTC_HOUR = 9;

let lastRunAt = 0;

/** Pode ser chamada a cada rodada: só faz alguma coisa uma vez por hora (e logo depois de o servidor ligar). */
export async function runMaintenance(): Promise<void> {
  if (Date.now() - lastRunAt < HOUR) return;
  lastRunAt = Date.now();
  try {
    await expireOldWaits();
    await eraseRemovedAccounts().catch((err) => failed("contas removidas", err));
    // A Meta pediu para esperar: o resto fica para a próxima hora.
    if (metaPace() === "parado") return;
    await checkNotices();
    if (await claimDailyCheck()) await dailyCheck();
  } catch (err) {
    console.error("[rotina] erro:", errorMessage(err));
  }
}

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

async function eraseRemovedAccounts() {
  const usernames = await deleteRemovedAccounts();
  if (usernames.length === 0) return;
  console.log(`[rotina] dados apagados de ${usernames.length} conta(s) removida(s)`);
  // As capas dos posts delas ficaram sem dono.
  await cleanupStorage();
}

async function checkNotices() {
  const { data, error } = await db()
    .from("accounts")
    .select("ig_user_id, username, access_token_enc")
    .neq("status", "expired")
    .returns<{ ig_user_id: string; username: string; access_token_enc: string }[]>();
  if (error) throw new Error(`Supabase: ${error.message}`);
  for (const account of data ?? []) {
    await ensureNotices(account.username, account.ig_user_id, decryptSecret(account.access_token_enc));
  }
}

/** Liga os avisos na hora de uma conta, se estiverem desligados. Falhar não é grave: a leitura continua atendendo. */
export async function ensureNotices(username: string, igUserId: string, token: string): Promise<void> {
  try {
    if (await turnOnNotices(token, igUserId)) console.log(`[rotina] avisos na hora ligados para @${username}`);
  } catch (err) {
    console.error(`[rotina] não consegui ligar os avisos na hora de @${username}:`, errorMessage(err));
  }
}

/** A conferência de hoje já foi feita? Se não, reserva (dois servidores ao mesmo tempo não fazem em dobro). */
async function claimDailyCheck(): Promise<boolean> {
  const due = new Date();
  due.setUTCHours(DAILY_AT_UTC_HOUR, 0, 0, 0);
  if (due.getTime() > Date.now()) due.setUTCDate(due.getUTCDate() - 1);
  const { data, error } = await db()
    .from("accounts")
    .update({ token_checked_at: new Date().toISOString() })
    .neq("status", "expired")
    .or(`token_checked_at.is.null,token_checked_at.lt.${due.toISOString()}`)
    .select("id");
  if (error) throw new Error(`Supabase: ${error.message}`);
  return (data ?? []).length > 0;
}

/** Confere o acesso das contas na Meta e, mesmo se uma parte falhar, atualiza os dados e limpa o armazenamento. */
export async function dailyCheck() {
  const accounts = await syncAccounts();
  if (accounts.failed.length > 0 || accounts.expired.length > 0) {
    console.error("[rotina] contas com problema:", { expired: accounts.expired, failed: accounts.failed });
  }
  // Os números da tela Dados, para abrir sempre com os dados do dia.
  const dados = await refreshDashboards({ all: true }).catch((err) => failed("dados", err));
  // Mídias de posts já resolvidos e sobras com mais de 24 h.
  const faxina = await cleanupStorage().catch((err) => failed("faxina", err));
  console.log(`[rotina] conferência do dia: ${accounts.ok.length} conta(s) em ordem, dados: ${dados}, arquivos apagados: ${faxina}`);
  return { ...accounts, dados, faxina };
}

function failed(what: string, err: unknown): string {
  console.error(`[rotina] ${what}:`, errorMessage(err));
  return errorMessage(err);
}
