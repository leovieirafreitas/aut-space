import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "./env";

let client: SupabaseClient | null = null;

/** Sem limite, uma consulta travada seguraria a fila de uma pessoa por 5 minutos (ou 20, porque leituras são repetidas). */
const TIMEOUT_MS = 15_000;

/** Cliente do Supabase com a chave secreta. Só roda no servidor; nunca vai para o navegador. */
export function db(): SupabaseClient {
  if (!client) {
    client = createClient(env.supabaseUrl, env.supabaseSecretKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      db: { timeout: TIMEOUT_MS },
    });
  }
  return client;
}
