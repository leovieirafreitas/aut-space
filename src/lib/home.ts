import "server-only";
import { db } from "./db";
import { ownedAccountIds } from "./owner";
import { getAccountTimeZone, monthStart } from "./timezone";

/* Início: resumo do mês e atividade recente das automações, tudo do nosso banco (abre na hora). */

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

export async function loadHome(): Promise<HomeSummary> {
  const since = monthStart(await getAccountTimeZone()).toISOString();
  const head = { count: "exact" as const, head: true };
  const ids = await ownedAccountIds();
  const [sentRuns, sentFollowups, contacts, flows, runs, gates, followups] = await Promise.all([
    db().from("automation_runs").select("id", head).in("account_id", ids).eq("dm_status", "sent").gte("updated_at", since),
    db().from("followups").select("id", head).in("account_id", ids).eq("status", "sent").gte("sent_at", since),
    db().from("contacts").select("id", head).in("account_id", ids),
    db().from("automations").select("active").in("account_id", ids).is("archived_at", null).returns<{ active: boolean }[]>(),
    db()
      .from("automation_runs")
      .select("automation_id, commenter_username, dm_status, created_at, updated_at, automations(name)")
      .in("account_id", ids)
      .order("created_at", { ascending: false })
      .limit(12)
      .returns<RunRow[]>(),
    db()
      .from("follow_gates")
      .select("automation_id, commenter_username, delivered_at, automations(name)")
      .in("account_id", ids)
      .eq("status", "delivered")
      .order("delivered_at", { ascending: false })
      .limit(6)
      .returns<{ automation_id: string; commenter_username: string | null; delivered_at: string; automations: { name: string } | null }[]>(),
    db()
      .from("followups")
      .select("automation_id, commenter_username, sent_at, automations(name)")
      .in("account_id", ids)
      .eq("status", "sent")
      .order("sent_at", { ascending: false })
      .limit(6)
      .returns<{ automation_id: string; commenter_username: string | null; sent_at: string; automations: { name: string } | null }[]>(),
  ]);

  const activity: Omit<ActivityItem, "agoMs">[] = [];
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
    activity: activity.slice(0, 10).map((a) => ({ ...a, agoMs: Date.now() - new Date(a.at).getTime() })),
  };
}
