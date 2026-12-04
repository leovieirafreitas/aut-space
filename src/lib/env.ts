import "server-only";

/** Lê uma variável de ambiente obrigatória e explica o que falta quando ela não existe. */
function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new ConfigError(`Falta a variável de ambiente ${name}. Veja o .env.example.`);
  }
  return value;
}

export class ConfigError extends Error {
  name = "ConfigError";
}

/**
 * Variáveis do servidor. São lidas na hora do uso (getters), então uma
 * página que não precisa da Meta abre mesmo sem as chaves configuradas.
 */
export const env = {
  /** URL pública do app, sem barra no fim. Ex.: https://localhost:3000 */
  get appUrl() {
    return required("APP_URL").replace(/\/+$/, "");
  },
  /** ID do app na Meta (o número no topo do painel do app). */
  get metaAppId() {
    return required("META_APP_ID");
  },
  /** Chave secreta do app (Configurações do app → Básico). Só no servidor. */
  get metaAppSecret() {
    return required("META_APP_SECRET");
  },
  /** ID da configuração do login unificado (Casos de uso → Instagram → API setup with Unified login). */
  get metaLoginConfigId() {
    return required("META_LOGIN_CONFIG_ID");
  },
  get graphVersion() {
    return process.env.IG_GRAPH_VERSION?.trim() || "v27.0";
  },
  get supabaseUrl() {
    return required("SUPABASE_URL");
  },
  /** Chave secreta do Supabase (sb_secret_… ou a service_role antiga). Só no servidor. */
  get supabaseSecretKey() {
    return required("SUPABASE_SECRET_KEY");
  },
  /** 32 bytes em base64, para criptografar os tokens do Instagram. */
  get tokenEncryptionKey(): Buffer {
    const key = Buffer.from(required("TOKEN_ENCRYPTION_KEY"), "base64");
    if (key.length !== 32) {
      throw new ConfigError("TOKEN_ENCRYPTION_KEY precisa ter 32 bytes em base64 (gere com: openssl rand -base64 32).");
    }
    return key;
  },
  /** Segredo que assina o cookie de sessão do painel. */
  get sessionSecret() {
    const secret = required("SESSION_SECRET");
    if (secret.length < 32) {
      throw new ConfigError("SESSION_SECRET precisa ter pelo menos 32 caracteres.");
    }
    return secret;
  },
  /** Segredo que protege as rotas de cron. */
  get cronSecret() {
    return required("CRON_SECRET");
  },
  /** E-mail de quem entra no painel. */
  get adminEmail() {
    return required("ADMIN_EMAIL").toLowerCase();
  },
  /** Hash scrypt da senha do painel (npm run senha -- "senha"). */
  get adminPasswordHash() {
    return required("ADMIN_PASSWORD_HASH");
  },
  /**
   * Login opcional do analista da Meta (análise do app). Ele entra num espaço separado:
   * só vê as contas que ele mesmo conectar. Sem as duas variáveis, esse login não existe.
   */
  get reviewer(): { email: string; passwordHash: string } | null {
    const email = process.env.REVIEWER_EMAIL?.trim().toLowerCase();
    const passwordHash = process.env.REVIEWER_PASSWORD_HASH?.trim();
    return email && passwordHash ? { email, passwordHash } : null;
  },
  /** @ que podem ser conectados, em minúsculas e sem @. */
  get allowedUsernames(): string[] {
    return (process.env.ALLOWED_IG_USERNAMES ?? "")
      .split(",")
      .map((u) => u.trim().replace(/^@/, "").toLowerCase())
      .filter(Boolean);
  },
};

export function instagramRedirectUri() {
  return `${env.appUrl}/api/auth/instagram/callback`;
}

export function cookiesAreSecure() {
  try {
    return env.appUrl.startsWith("https://");
  } catch {
    return process.env.NODE_ENV === "production";
  }
}
