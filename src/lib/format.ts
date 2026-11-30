const TIME_ZONE = "America/Sao_Paulo";
const DAY = 24 * 60 * 60 * 1000;

const compact = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 });
const dateFormat = new Intl.DateTimeFormat("pt-BR", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: TIME_ZONE,
});

export function formatCount(value: number | null): string {
  return value == null ? "—" : compact.format(value);
}

export function formatDate(date: Date): string {
  return dateFormat.format(date).replace(/\./g, "");
}

export function daysUntil(date: Date, now = Date.now()): number {
  return Math.ceil((date.getTime() - now) / DAY);
}

const dateTimeFormat = new Intl.DateTimeFormat("pt-BR", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: TIME_ZONE,
});

/** "29 nov, 20:15" no horário de Brasília. */
export function formatDateTime(date: Date): string {
  return dateTimeFormat.format(date).replace(/\./g, "").replace(" de ", " ");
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
