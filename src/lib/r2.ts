import "server-only";
import { createHash, createHmac } from "node:crypto";

/*
  Cloudflare R2: armazenamento de arquivos grandes (vídeo em qualquer tamanho até 5 GB).
  O navegador (ou o Claude) manda o arquivo direto para o R2 por um endereço assinado, e a Meta baixa pelo
  endereço público. Só liga quando as cinco variáveis R2_* existem; sem elas o Aut Space usa o Supabase.
  API compatível com S3: as assinaturas são AWS Signature V4, feitas aqui mesmo (sem SDK).
*/

type Config = { accountId: string; accessKeyId: string; secretAccessKey: string; bucket: string; publicUrl: string };

export function r2Config(): Config | null {
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  const bucket = process.env.R2_BUCKET?.trim();
  const publicUrl = process.env.R2_PUBLIC_URL?.trim().replace(/\/+$/, "");
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket || !publicUrl) return null;
  return { accountId, accessKeyId, secretAccessKey, bucket, publicUrl };
}

export const r2Enabled = () => r2Config() !== null;

/** Tamanho máximo de um envio único para o R2. */
export const R2_MAX_BYTES = 5 * 1024 * 1024 * 1024;

const hmac = (key: Buffer | string, value: string) => createHmac("sha256", key).update(value).digest();
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
/** Codificação de URL do jeito que o SigV4 exige (RFC 3986). */
const enc = (value: string) => encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** Endereço assinado (SigV4 na query) para uma operação em um objeto do bucket. */
export function presignR2(method: "PUT" | "GET" | "DELETE", key: string, expiresSeconds = 3600, now = new Date()): string {
  const c = r2Config();
  if (!c) throw new Error("R2 não configurado.");
  const host = `${c.accountId}.r2.cloudflarestorage.com`;
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const date = amzDate.slice(0, 8);
  const scope = `${date}/auto/s3/aws4_request`;
  const path = `/${c.bucket}/${key.split("/").map(enc).join("/")}`;
  const query = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", `${c.accessKeyId}/${scope}`],
    ["X-Amz-Date", amzDate],
    ["X-Amz-Expires", String(expiresSeconds)],
    ["X-Amz-SignedHeaders", "host"],
  ]
    .map(([k, v]) => `${enc(k)}=${enc(v)}`)
    .sort()
    .join("&");
  const canonical = [method, path, query, `host:${host}\n`, "host", "UNSIGNED-PAYLOAD"].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonical)].join("\n");
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${c.secretAccessKey}`, date), "auto"), "s3"), "aws4_request");
  const signature = createHmac("sha256", signingKey).update(toSign).digest("hex");
  return `https://${host}${path}?${query}&X-Amz-Signature=${signature}`;
}

/** Endereço público de um objeto (o que a Meta baixa). */
export function r2PublicUrl(key: string): string {
  const c = r2Config();
  if (!c) throw new Error("R2 não configurado.");
  return `${c.publicUrl}/${key.split("/").map(enc).join("/")}`;
}

/** Se o endereço é de um objeto nosso no R2, devolve a chave dele. */
export function r2KeyFromUrl(url: string | null | undefined): string | null {
  const c = r2Config();
  if (!c || !url || !url.startsWith(`${c.publicUrl}/`)) return null;
  return decodeURIComponent(url.slice(c.publicUrl.length + 1).split("?")[0]);
}

export async function deleteR2Objects(keys: string[]) {
  await Promise.all(
    keys.map((key) => fetch(presignR2("DELETE", key, 300), { method: "DELETE", cache: "no-store" }).catch(() => null)),
  );
}
