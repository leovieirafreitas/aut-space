import "server-only";
import { env, instagramRedirectUri } from "./env";

/*
  Cliente da API do Instagram com login unificado (Instagram API with Unified Login).
  É o modelo da Meta para apps novos: Login do Facebook para Empresas com uma configuração (config_id),
  token de usuário do sistema da empresa (BISU, pode não vencer) e chamadas em graph.facebook.com.
  A pessoa pode entrar com Instagram ou Facebook e não precisa de Página do Facebook.
  Sem SDK de terceiros: fetch direto nos endpoints oficiais.
  Docs: https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started
*/

/** Permissões que a configuração de login precisa ter. Quem decide é o config_id no painel da Meta. */
export const INSTAGRAM_PERMISSIONS = [
  "instagram_basic",
  "instagram_content_publish",
  "instagram_manage_comments",
  "instagram_manage_messages",
  "instagram_manage_insights",
] as const;

export type InstagramPermission = (typeof INSTAGRAM_PERMISSIONS)[number];

const GRAPH_URL = "https://graph.facebook.com";

/** Erro devolvido pela Graph API. */
export class InstagramApiError extends Error {
  name = "InstagramApiError";
  constructor(
    message: string,
    readonly status: number,
    readonly code?: number,
    readonly subcode?: number,
    readonly type?: string,
  ) {
    super(message);
  }
}

type Json = Record<string, unknown>;

async function readJson(res: Response, step: string): Promise<Json> {
  const text = await res.text();
  let json: Json | null = null;
  try {
    json = JSON.parse(text) as Json;
  } catch {
    // resposta não é JSON
  }

  // { error: { message, type, code, error_subcode, fbtrace_id } }
  const graphError = json?.error as Json | undefined;
  if (graphError && typeof graphError === "object") {
    throw new InstagramApiError(
      `${step}: ${String(graphError.message ?? "erro desconhecido")}`,
      res.status,
      Number(graphError.code) || undefined,
      Number(graphError.error_subcode) || undefined,
      typeof graphError.type === "string" ? graphError.type : undefined,
    );
  }
  if (!res.ok || !json) {
    throw new InstagramApiError(`${step}: HTTP ${res.status}`, res.status);
  }
  return json;
}

function graphUrl(path: string, params: Record<string, string> = {}) {
  const url = new URL(`${GRAPH_URL}/${env.graphVersion}/${path.replace(/^\//, "")}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url;
}

/** Chamada GET autenticada na Graph API. */
export async function graphGet(path: string, token: string, params: Record<string, string> = {}): Promise<Json> {
  const res = await fetch(graphUrl(path, params), {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  return readJson(res, `GET /${path}`);
}

/** 1. URL para onde mandamos a pessoa entrar (Instagram ou Facebook) e escolher as contas. */
export function buildAuthorizeUrl({ state }: { state: string }): string {
  const url = new URL(`https://www.facebook.com/${env.graphVersion}/dialog/oauth`);
  url.searchParams.set("client_id", env.metaAppId);
  url.searchParams.set("config_id", env.metaLoginConfigId);
  url.searchParams.set("redirect_uri", instagramRedirectUri());
  url.searchParams.set("response_type", "code");
  url.searchParams.set("state", state);
  // Mostra as opções "Entrar com Instagram" e "Entrar com Facebook" e pede login de novo.
  url.searchParams.set("prompt", "login");
  return url.toString();
}

/** 2. Troca o código pelo token de usuário do sistema da empresa (BISU). Só no servidor: usa o App Secret. */
export async function exchangeCodeForToken(code: string): Promise<{ accessToken: string }> {
  const url = graphUrl("oauth/access_token", {
    client_id: env.metaAppId,
    client_secret: env.metaAppSecret,
    redirect_uri: instagramRedirectUri(),
    code: code.replace(/#_$/, ""),
  });
  const res = await fetch(url, { cache: "no-store" });
  const json = await readJson(res, "Troca do código");
  if (typeof json.access_token !== "string") {
    throw new InstagramApiError("Troca do código: resposta sem access_token", res.status);
  }
  return { accessToken: json.access_token };
}

export type TokenInfo = {
  isValid: boolean;
  /** null quando o token não vence (expires_at = 0). */
  expiresAt: Date | null;
  scopes: string[];
  type: string | null;
};

/** 3. Inspeciona o token: se vale, quando vence e quais permissões foram concedidas. */
export async function inspectToken(token: string): Promise<TokenInfo> {
  const url = graphUrl("debug_token", {
    input_token: token,
    access_token: `${env.metaAppId}|${env.metaAppSecret}`,
  });
  const res = await fetch(url, { cache: "no-store" });
  const json = await readJson(res, "Inspeção do token");
  const data = (json.data ?? {}) as Json;
  const expiresAt = Number(data.expires_at) || 0;
  return {
    isValid: data.is_valid === true,
    expiresAt: expiresAt > 0 ? new Date(expiresAt * 1000) : null,
    scopes: Array.isArray(data.scopes) ? data.scopes.map(String) : [],
    type: typeof data.type === "string" ? data.type : null,
  };
}

/** 4. Portfólio empresarial de quem conectou. Com token BISU, /me é o usuário do sistema da integração. */
export async function getClientBusinessId(token: string): Promise<string | null> {
  const json = await graphGet("me", token, { fields: "client_business_id" });
  return json.client_business_id != null ? String(json.client_business_id) : null;
}

/** 5. Contas profissionais do Instagram que a pessoa escolheu compartilhar no login. */
export async function getAssignedInstagramAccounts(token: string): Promise<{ id: string; username: string | null }[]> {
  const json = await graphGet("me/assigned_instagram_accounts", token, { fields: "id,username" });
  const data = Array.isArray(json.data) ? (json.data as Json[]) : [];
  return data
    .filter((item) => item.id != null)
    .map((item) => ({ id: String(item.id), username: typeof item.username === "string" ? item.username : null }));
}

export type InstagramProfile = {
  /** ID da conta profissional do Instagram. Vai nos caminhos /{ig-id}/media, /{ig-id}/messages… */
  igUserId: string;
  username: string;
  name: string | null;
  profilePictureUrl: string | null;
  followersCount: number | null;
  followsCount: number | null;
  mediaCount: number | null;
};

const PROFILE_FIELDS = "id,username,name,profile_picture_url,followers_count,follows_count,media_count";

function numberOrNull(value: unknown): number | null {
  const n = Number(value);
  return value == null || Number.isNaN(n) ? null : n;
}

/** 6. Perfil de uma conta profissional do Instagram. */
export async function getInstagramProfile(token: string, igUserId: string): Promise<InstagramProfile> {
  const json = await graphGet(igUserId, token, { fields: PROFILE_FIELDS });
  if (typeof json.username !== "string") {
    throw new InstagramApiError("Perfil: resposta sem username", 200);
  }
  return {
    igUserId: String(json.id ?? igUserId),
    username: json.username,
    name: typeof json.name === "string" ? json.name : null,
    profilePictureUrl: typeof json.profile_picture_url === "string" ? json.profile_picture_url : null,
    followersCount: numberOrNull(json.followers_count),
    followsCount: numberOrNull(json.follows_count),
    mediaCount: numberOrNull(json.media_count),
  };
}
