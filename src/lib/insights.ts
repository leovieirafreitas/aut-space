import "server-only";
import { db } from "./db";
import { decryptSecret } from "./crypto";
import { graphGet, listMediaPage, type InstagramMedia } from "./instagram";

/*
  Dados (Fase 3): métricas da conta e dos posts lidas na hora da API oficial (Instagram Insights, v27),
  mais o funil das automações, que vem do nosso banco.
*/

const DAY = 86_400;

export type Period = 7 | 30;

export type AccountTotals = {
  views: number;
  reach: number;
  accountsEngaged: number;
  totalInteractions: number;
  likes: number;
  comments: number;
  shares: number;
  saves: number;
  replies: number;
  profileViews: number;
  websiteClicks: number;
  profileLinksTaps: number;
  follows: number;
  unfollows: number;
};

export type DailyPoint = { date: string; value: number };

export type PostStats = {
  id: string;
  caption: string | null;
  kind: "REEL" | "CARROSSEL" | "FOTO" | "VIDEO";
  permalink: string | null;
  thumbnail: string | null;
  timestamp: string | null;
  reach: number | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saved: number | null;
  interactions: number | null;
  avgWatchSeconds: number | null;
};

export type Funnel = {
  matched: number;
  sent: number;
  gated: number;
  gateDelivered: number;
  failed: number;
  followups: number;
  newContacts: number;
};

export type WeekdayBucket = { weekday: number; posts: number; avgInteractions: number };

export type Dashboard = {
  username: string;
  followers: number | null;
  period: Period;
  current: AccountTotals;
  previous: AccountTotals | null;
  reachDaily: DailyPoint[];
  followerDaily: DailyPoint[];
  posts: PostStats[];
  weekdays: WeekdayBucket[];
  funnel: Funnel;
  errors: string[];
};

const TOTAL_METRICS = [
  "views",
  "reach",
  "accounts_engaged",
  "total_interactions",
  "likes",
  "comments",
  "shares",
  "saves",
  "replies",
  "profile_views",
  "website_clicks",
  "profile_links_taps",
] as const;

type Json = Record<string, unknown>;

function emptyTotals(): AccountTotals {
  return {
    views: 0,
    reach: 0,
    accountsEngaged: 0,
    totalInteractions: 0,
    likes: 0,
    comments: 0,
    shares: 0,
    saves: 0,
    replies: 0,
    profileViews: 0,
    websiteClicks: 0,
    profileLinksTaps: 0,
    follows: 0,
    unfollows: 0,
  };
}

async function accountTotals(token: string, ig: string, since: number, until: number): Promise<AccountTotals> {
  const range = { period: "day", metric_type: "total_value", since: String(since), until: String(until) };
  const [main, follow] = await Promise.all([
    graphGet(`${ig}/insights`, token, { ...range, metric: TOTAL_METRICS.join(",") }),
    graphGet(`${ig}/insights`, token, { ...range, metric: "follows_and_unfollows", breakdown: "follow_type" }).catch(
      () => null,
    ),
  ]);
  const values = new Map<string, number>();
  for (const item of (main.data as Json[]) ?? []) {
    values.set(String(item.name), Number((item.total_value as Json | undefined)?.value ?? 0));
  }
  const totals = emptyTotals();
  totals.views = values.get("views") ?? 0;
  totals.reach = values.get("reach") ?? 0;
  totals.accountsEngaged = values.get("accounts_engaged") ?? 0;
  totals.totalInteractions = values.get("total_interactions") ?? 0;
  totals.likes = values.get("likes") ?? 0;
  totals.comments = values.get("comments") ?? 0;
  totals.shares = values.get("shares") ?? 0;
  totals.saves = values.get("saves") ?? 0;
  totals.replies = values.get("replies") ?? 0;
  totals.profileViews = values.get("profile_views") ?? 0;
  totals.websiteClicks = values.get("website_clicks") ?? 0;
  totals.profileLinksTaps = values.get("profile_links_taps") ?? 0;

  const breakdown = ((follow?.data as Json[] | undefined)?.[0]?.total_value as Json | undefined)?.breakdowns as
    | Json[]
    | undefined;
  for (const result of (breakdown?.[0]?.results as Json[] | undefined) ?? []) {
    const type = (result.dimension_values as string[] | undefined)?.[0];
    const value = Number(result.value ?? 0);
    if (type === "FOLLOWER") totals.follows = value;
    if (type === "NON_FOLLOWER") totals.unfollows = value;
  }
  return totals;
}

async function daily(token: string, ig: string, metric: string, since: number, until: number): Promise<DailyPoint[]> {
  const json = await graphGet(`${ig}/insights`, token, {
    metric,
    period: "day",
    metric_type: "time_series",
    since: String(since),
    until: String(until),
  });
  const values = ((json.data as Json[])?.[0]?.values as { value: number; end_time: string }[] | undefined) ?? [];
  // end_time marca o fim do dia: o dia do valor é a véspera.
  return values.map((v) => ({
    date: new Date(new Date(v.end_time).getTime() - DAY * 1000).toISOString().slice(0, 10),
    value: Number(v.value ?? 0),
  }));
}

function kindOf(m: InstagramMedia): PostStats["kind"] {
  if (m.productType === "REELS") return "REEL";
  if (m.mediaType === "CAROUSEL_ALBUM") return "CARROSSEL";
  if (m.mediaType === "VIDEO") return "VIDEO";
  return "FOTO";
}

async function postStats(token: string, m: InstagramMedia): Promise<PostStats> {
  const kind = kindOf(m);
  const metrics = ["reach", "views", "likes", "comments", "shares", "saved", "total_interactions"];
  if (kind === "REEL") metrics.push("ig_reels_avg_watch_time");
  const values = new Map<string, number>();
  try {
    const json = await graphGet(`${m.id}/insights`, token, { metric: metrics.join(",") });
    for (const item of (json.data as Json[]) ?? []) {
      values.set(String(item.name), Number((item.values as { value: number }[] | undefined)?.[0]?.value ?? 0));
    }
  } catch {
    // Posts antigos ou de antes de virar conta profissional não têm insights: fica só o que vem na lista.
  }
  const pick = (k: string, fallback: number | null = null) => (values.has(k) ? values.get(k)! : fallback);
  const watch = pick("ig_reels_avg_watch_time");
  return {
    id: m.id,
    caption: m.caption,
    kind,
    permalink: m.permalink,
    thumbnail: m.thumbnailUrl ?? m.mediaUrl,
    timestamp: m.timestamp,
    reach: pick("reach"),
    views: pick("views"),
    likes: pick("likes", m.likeCount),
    comments: pick("comments", m.commentsCount),
    shares: pick("shares"),
    saved: pick("saved"),
    interactions: pick("total_interactions"),
    avgWatchSeconds: watch == null ? null : Math.round(watch / 100) / 10,
  };
}

/** Média de interações (curtidas + comentários) por dia da semana, nos posts recentes. */
function weekdayBuckets(media: InstagramMedia[]): WeekdayBucket[] {
  const fmt = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "America/Sao_Paulo" });
  const order = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const sums = order.map((_, weekday) => ({ weekday, posts: 0, total: 0 }));
  for (const m of media) {
    if (!m.timestamp) continue;
    const day = order.indexOf(fmt.format(new Date(m.timestamp)));
    if (day < 0) continue;
    sums[day].posts++;
    sums[day].total += (m.likeCount ?? 0) + (m.commentsCount ?? 0);
  }
  return sums.map((s) => ({ weekday: s.weekday, posts: s.posts, avgInteractions: s.posts ? Math.round(s.total / s.posts) : 0 }));
}

async function automationFunnel(accountId: string, sinceIso: string): Promise<Funnel> {
  const count = async (table: string, apply: (q: ReturnType<typeof base>) => ReturnType<typeof base>) => {
    const { count: c } = await apply(base(table));
    return c ?? 0;
  };
  function base(table: string) {
    return db().from(table).select("id", { count: "exact", head: true }).eq("account_id", accountId);
  }
  const [matched, sent, gated, gateDelivered, failed, followups, newContacts] = await Promise.all([
    count("automation_runs", (q) => q.gte("created_at", sinceIso).in("dm_status", ["sent", "gated", "failed"])),
    count("automation_runs", (q) => q.gte("created_at", sinceIso).eq("dm_status", "sent")),
    count("follow_gates", (q) => q.gte("created_at", sinceIso)),
    count("follow_gates", (q) => q.gte("created_at", sinceIso).eq("status", "delivered")),
    count("automation_runs", (q) => q.gte("created_at", sinceIso).eq("dm_status", "failed")),
    count("followups", (q) => q.gte("created_at", sinceIso).eq("status", "sent")),
    count("contacts", (q) => q.gte("first_seen_at", sinceIso)),
  ]);
  return { matched, sent, gated, gateDelivered, failed, followups, newContacts };
}

export async function loadDashboard(period: Period): Promise<Dashboard | null> {
  const { data: account } = await db()
    .from("accounts")
    .select("id, ig_user_id, username, followers_count, access_token_enc, status")
    .neq("status", "expired")
    .order("connected_at", { ascending: true })
    .limit(1)
    .maybeSingle<{
      id: string;
      ig_user_id: string;
      username: string;
      followers_count: number | null;
      access_token_enc: string;
      status: string;
    }>();
  if (!account) return null;

  const token = decryptSecret(account.access_token_enc);
  const ig = account.ig_user_id;
  const until = Math.floor(Date.now() / 1000);
  const since = until - period * DAY;
  const errors: string[] = [];
  const soft = <T,>(label: string, fallback: T) => (err: unknown) => {
    errors.push(`${label}: ${err instanceof Error ? err.message : String(err)}`);
    return fallback;
  };

  const [current, previous, reachDaily, followerDaily, page, funnel] = await Promise.all([
    accountTotals(token, ig, since, until).catch(soft("Métricas da conta", emptyTotals())),
    accountTotals(token, ig, since - period * DAY, since).catch(() => null),
    daily(token, ig, "reach", since, until).catch(soft("Alcance por dia", [] as DailyPoint[])),
    daily(token, ig, "follower_count", since, until).catch(() => [] as DailyPoint[]),
    listMediaPage(token, ig, 50).catch(soft("Posts", { media: [] as InstagramMedia[], next: null })),
    automationFunnel(account.id, new Date(since * 1000).toISOString()),
  ]);

  // Posts do período (no mínimo os 12 mais recentes), com as métricas de cada um.
  const inPeriod = page.media.filter((m) => m.timestamp && new Date(m.timestamp).getTime() / 1000 >= since);
  const chosen = (inPeriod.length >= 12 ? inPeriod : page.media.slice(0, 12)).slice(0, 30);
  const posts = await Promise.all(chosen.map((m) => postStats(token, m)));

  return {
    username: account.username,
    followers: account.followers_count,
    period,
    current,
    previous,
    reachDaily,
    followerDaily,
    posts,
    weekdays: weekdayBuckets(page.media),
    funnel,
    errors,
  };
}
