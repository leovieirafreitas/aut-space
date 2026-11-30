import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { db } from "./db";

/* Chaves de acesso do MCP: "aut_" + 32 bytes aleatórios. No banco, só o SHA-256. */

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export type ApiToken = { id: string; name: string; hint: string; createdAt: Date; lastUsedAt: Date | null };

export async function createApiToken(name: string): Promise<{ token: string; id: string }> {
  const token = `aut_${randomBytes(32).toString("base64url")}`;
  const { data, error } = await db()
    .from("api_tokens")
    .insert({ name, token_hash: hash(token), token_hint: `${token.slice(0, 8)}…${token.slice(-4)}` })
    .select("id")
    .single<{ id: string }>();
  if (error || !data) throw new Error(`Supabase: ${error?.message ?? "sem resposta"}`);
  return { token, id: data.id };
}

export async function listApiTokens(): Promise<ApiToken[]> {
  const { data, error } = await db()
    .from("api_tokens")
    .select("id, name, token_hint, created_at, last_used_at")
    .is("revoked_at", null)
    .order("created_at", { ascending: false });
  if (error) throw new Error(`Supabase: ${error.message}`);
  return (data ?? []).map((r) => ({
    id: r.id,
    name: r.name,
    hint: r.token_hint,
    createdAt: new Date(r.created_at),
    lastUsedAt: r.last_used_at ? new Date(r.last_used_at) : null,
  }));
}

export async function revokeApiToken(id: string) {
  await db().from("api_tokens").update({ revoked_at: new Date().toISOString() }).eq("id", id);
}

/** Confere a chave e registra o uso. Devolve o nome da chave, ou null se não vale. */
export async function verifyApiToken(token: string): Promise<string | null> {
  if (!/^aut_[A-Za-z0-9_-]{30,}$/.test(token)) return null;
  const { data } = await db()
    .from("api_tokens")
    .select("id, name")
    .eq("token_hash", hash(token))
    .is("revoked_at", null)
    .maybeSingle<{ id: string; name: string }>();
  if (!data) return null;
  await db().from("api_tokens").update({ last_used_at: new Date().toISOString() }).eq("id", data.id);
  return data.name;
}
