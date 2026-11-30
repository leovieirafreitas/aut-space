import { cache } from "react";

const DEFAULT_TIME_ZONE = "America/Sao_Paulo";
/** Guarda o fuso da conta durante uma requisição (uma por renderização no servidor). */
const requestZone = cache(() => ({ tz: DEFAULT_TIME_ZONE }));
export function setRequestTimeZone(tz: string) {
  requestZone().tz = tz;
}
const zone = () => requestZone().tz;
const DAY = 24 * 60 * 60 * 1000;

const compact = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 });
export function formatCount(value: number | null): string {
  return value == null ? "—" : compact.format(value);
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(kind: "date" | "datetime", tz: string) {
  const key = `${kind}:${tz}`;
  let f = formatters.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(
      "pt-BR",
      kind === "date"
        ? { day: "numeric", month: "short", year: "numeric", timeZone: tz }
        : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: tz },
    );
    formatters.set(key, f);
  }
  return f;
}

/** "29 nov 2026" no fuso da conta. */
export function formatDate(date: Date, tz = zone()): string {
  return formatter("date", tz).format(date).replace(/\./g, "");
}

export function daysUntil(date: Date, now = Date.now()): number {
  return Math.ceil((date.getTime() - now) / DAY);
}

/** "29 nov, 20:15" no fuso da conta (o do navegador de quem usa o painel). */
export function formatDateTime(date: Date, tz = zone()): string {
  return formatter("datetime", tz).format(date).replace(/\./g, "").replace(" de ", " ");
}

/** "agora", "há 5 min", "há 3 h", "há 2 dias". */
export function formatAgo(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return "agora";
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.floor(h / 24);
  return `há ${d} ${d === 1 ? "dia" : "dias"}`;
}
