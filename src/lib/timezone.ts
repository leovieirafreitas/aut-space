import "server-only";
import { db } from "./db";
import { currentOwner, ownerOrNull } from "./owner";
import { setRequestTimeZone } from "./format";

export const DEFAULT_TIME_ZONE = "America/Sao_Paulo";

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){1,2}$|^UTC$/.test(tz);
  } catch {
    return false;
  }
}

/** Fuso salvo na conta (vem do navegador de quem usa o painel). */
export async function getAccountTimeZone(): Promise<string> {
  // No painel, o fuso da conta de quem entrou. Sem sessão (rotinas internas), o da primeira conta.
  const owner = await ownerOrNull();
  let query = db().from("accounts").select("timezone").neq("status", "expired");
  if (owner) query = query.eq("owner", owner);
  const { data } = await query
    .order("connected_at", { ascending: true })
    .limit(1)
    .maybeSingle<{ timezone: string | null }>();
  const tz = data?.timezone ?? DEFAULT_TIME_ZONE;
  return isValidTimeZone(tz) ? tz : DEFAULT_TIME_ZONE;
}

/** Páginas chamam isto antes de mostrar datas: os formatadores passam a usar o fuso da conta nesta requisição. */
export async function applyAccountTimeZone(): Promise<string> {
  const tz = await getAccountTimeZone();
  setRequestTimeZone(tz);
  return tz;
}

export async function saveAccountTimeZone(tz: string) {
  if (!isValidTimeZone(tz)) return;
  await db().from("accounts").update({ timezone: tz }).eq("owner", await currentOwner()).neq("timezone", tz);
}

/** Minutos de diferença do fuso para o UTC naquele instante (Manaus = -240). */
function offsetMinutes(tz: string, at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return Math.round((asUtc - at.getTime()) / 60_000);
}

/** "2026-12-01T18:00" no fuso dado → instante certo. Se já vier com fuso (Z ou ±hh:mm), respeita. */
export function parseLocalDateTime(raw: string, tz: string): Date {
  if (/([zZ]|[+-]\d{2}:?\d{2})$/.test(raw)) return new Date(raw);
  const naive = new Date(`${raw}Z`);
  if (Number.isNaN(naive.getTime())) return naive;
  const guess = new Date(naive.getTime() - offsetMinutes(tz, naive) * 60_000);
  // Segunda passada acerta a virada de horário de verão.
  return new Date(naive.getTime() - offsetMinutes(tz, guess) * 60_000);
}

/** Começo do mês corrente no fuso dado. */
export function monthStart(tz: string, now = new Date()): Date {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit" }).format(now);
  return parseLocalDateTime(`${parts}-01T00:00:00`, tz);
}
