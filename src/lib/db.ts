import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "./env";
import { tableChanged } from "./memory";

let client: SupabaseClient | null = null;

/** Sem limite, uma consulta travada seguraria a fila de uma pessoa por 5 minutos (ou 20, porque leituras são repetidas). */
const TIMEOUT_MS = 15_000;

/** Cliente do Supabase com a chave secreta. Só roda no servidor; nunca vai para o navegador. */
export function db(): SupabaseClient {
  if (!client) {
    client = createClient(env.supabaseUrl, env.supabaseSecretKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      db: { timeout: TIMEOUT_MS },
      global: { fetch: fetchAndTell },
    });
  }
  return client;
}

/** Tabelas lidas pelas telas: uma função do banco que a gente não conhece conta como mudança em todas. */
const SCREEN_TABLES = ["accounts", "automations", "automation_runs", "follow_gates", "followups", "contacts", "scheduled_posts", "insights_snapshots"];
const FUNCTIONS: Record<string, string[]> = { record_contact: ["contacts"], open_gate_accounts: [] };

/** Anotações do motor, gravadas a toda hora, que nenhuma tela guardada na memória mostra. */
const ENGINE_NOTES = new Set(["last_polled_at", "last_error", "last_checked_at", "locked_until", "meta_paused_until", "meta_pause_level"]);

/** O mesmo fetch de sempre. Depois de uma gravação, avisa a memória das telas qual tabela mudou. */
async function fetchAndTell(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init);
  } finally {
    // Também quando deu erro: a gravação pode ter chegado ao banco antes de a conexão cair.
    for (const table of changedTables(String(input instanceof Request ? input.url : input), init)) tableChanged(table);
  }
}

function changedTables(url: string, init?: RequestInit): string[] {
  const method = (init?.method ?? "GET").toUpperCase();
  if (method === "GET" || method === "HEAD") return [];
  const [, rpc, name] = /\/rest\/v1\/(rpc\/)?([a-z_]+)/.exec(url) ?? [];
  if (!name) return [];
  if (rpc) return FUNCTIONS[name] ?? SCREEN_TABLES;
  return method === "PATCH" && onlyEngineNotes(name, init?.body) ? [] : [name];
}

function onlyEngineNotes(table: string, body: RequestInit["body"]): boolean {
  // Na Agenda, o erro aparece na lista.
  if (table === "scheduled_posts" || typeof body !== "string") return false;
  try {
    return Object.keys(JSON.parse(body)).every((column) => ENGINE_NOTES.has(column));
  } catch {
    return false;
  }
}
