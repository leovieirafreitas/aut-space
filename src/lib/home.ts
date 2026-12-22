import "server-only";
import type { Account } from "./accounts";
import { db } from "./db";
import { remember } from "./memory";
import { accountZone, monthStart } from "./timezone";

/* Início: resumo do mês e atividade recente das automações de uma conta, tudo do nosso banco (abre na hora). */

export type ActivityItem = {
  at: string;
  kind: "comment" | "dm" | "gated" | "gate_delivered" | "followup" | "failed";
  who: string | null;
  flow: string | null;
  flowId: string | null;
  /** Quanto tempo faz, em ms (calculado aqui para a tela não depender do relógio). */
  agoMs: number;
};

export type HomeSummary = {
  dmsThisMonth: number;
  contacts: number;
  activeFlows: number;
  pausedFlows: number;
  activity: ActivityItem[];
};

type RunRow = {
  automation_id: string;
  commenter_username: string | null;
  dm_status: string;
  created_at: string;
  updated_at: string;
  automations: { name: string } | null;
};

type StoredActivity = Omit<ActivityItem, "agoMs">;

const HOME_TABLES = ["automation_runs", "followups", "follow_gates", "contacts", "automations"];

export async function loadHome(account: Pick<Account, "id" | "timezone">): Promise<HomeSummary> {
  const since = monthStart(accountZone(account)).toISOString();
  const home = await remember(`início ${account.id} ${since}`, HOME_TABLES, () => queryHome(account.id, since));
  // "Há 5 min" é calculado na hora de mostrar, não quando foi guardado.
  const now = Date.now();
  return { ...home, activity: home.activity.map((a) => ({ ...a, agoMs: now - new Date(a.at).getTime() })) };
}

async function queryHome(accountId: string, since: string): Promise<Omit<HomeSummary, "activity"> & { activity: StoredActivity[] }> {
  const head = { count: "exact" as const, head: true };
  const [sentRuns, sentFollowups, contacts, flows, runs, gates, followups] = await Promise.all([
    db().from("automation_runs").select("id", head).eq("account_id", accountId).eq("dm_status", "sent").gte("updated_at", since),
    db().from("followups").select("id", head).eq("account_id", accountId).eq("status", "sent").gte("sent_at", since),
    db().from("contacts").select("id", head).eq("account_id", accountId),
    db().from("automations").select("active").eq("account_id", accountId).is("archived_at", null).returns<{ active: boolean }[]>(),
    db()
      .from("automation_runs")
      .select("automation_id, commenter_username, dm_status, created_at, updated_at, automations(name)")
      .eq("account_id", accountId)
      .order("created_at", { ascending: false })
      .limit(12)
      .returns<RunRow[]>(),
    db()
      .from("follow_gates")
      .select("automation_id, commenter_username, delivered_at, automations(name)")
      .eq("account_id", accountId)
      .eq("status", "delivered")
      .order("delivered_at", { ascending: false })
      .limit(6)
      .returns<{ automation_id: string; commenter_username: string | null; delivered_at: string; automations: { name: string } | null }[]>(),
    db()
      .from("followups")
      .select("automation_id, commenter_username, sent_at, automations(name)")
      .eq("account_id", accountId)
      .eq("status", "sent")
      .order("sent_at", { ascending: false })
      .limit(6)
      .returns<{ automation_id: string; commenter_username: string | null; sent_at: string; automations: { name: string } | null }[]>(),
  ]);

  // Uma consulta que falhou não pode virar um zero guardado na memória.
  const failed = [sentRuns, sentFollowups, contacts, flows, runs, gates, followups].find((r) => r.error);
  if (failed) throw new Error(`Supabase: ${failed.error!.message || `erro ${failed.status}`}`);

  const activity: StoredActivity[] = [];
  for (const r of runs.data ?? []) {
    const base = { who: r.commenter_username, flow: r.automations?.name ?? null, flowId: r.automation_id };
    activity.push({ ...base, at: r.created_at, kind: "comment" });
    if (r.dm_status === "sent") activity.push({ ...base, at: r.updated_at, kind: "dm" });
    if (r.dm_status === "gated") activity.push({ ...base, at: r.updated_at, kind: "gated" });
    if (r.dm_status === "failed") activity.push({ ...base, at: r.updated_at, kind: "failed" });
  }
  for (const g of gates.data ?? []) {
    activity.push({
      at: g.delivered_at,
      kind: "gate_delivered",
      who: g.commenter_username,
      flow: g.automations?.name ?? null,
      flowId: g.automation_id,
    });
  }
  for (const f of followups.data ?? []) {
    activity.push({ at: f.sent_at, kind: "followup", who: f.commenter_username, flow: f.automations?.name ?? null, flowId: f.automation_id });
  }
  activity.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());

  const list = flows.data ?? [];
  return {
    dmsThisMonth: (sentRuns.count ?? 0) + (sentFollowups.count ?? 0),
    contacts: contacts.count ?? 0,
    activeFlows: list.filter((f) => f.active).length,
    pausedFlows: list.filter((f) => !f.active).length,
    activity: activity.slice(0, 10),
  };
}
