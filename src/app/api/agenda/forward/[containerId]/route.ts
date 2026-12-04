import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { decryptSecret } from "@/lib/crypto";
import { env } from "@/lib/env";
import { forwardStoredVideo } from "@/lib/instagram";
import { SESSION_COOKIE, unsealSession } from "@/lib/session";
import { verifyUploadTicket } from "@/lib/upload-ticket";

export const maxDuration = 300;

const MAX_FILE = 1024 * 1024 * 1024; // 1 GB, o teto da Meta para Reels
const MAX_PART = 50 * 1024 * 1024;

/**
 * Manda para a Meta um vídeo que já está guardado em partes no nosso armazenamento.
 * Tudo sai deste único processo, pela mesma conexão: a Meta não junta pedaços que chegam por caminhos diferentes.
 * Se o tempo acabar antes do fim, devolve { complete: false } e quem chamou chama de novo.
 * Quando termina, as partes são apagadas: o vídeo passa pelo nosso armazenamento só durante o envio.
 */
export async function POST(request: NextRequest, ctx: RouteContext<"/api/agenda/forward/[containerId]">) {
  const { containerId } = await ctx.params;
  // Entra quem está logado no painel, ou quem tem o bilhete temporário daquele envio (Claude pelo MCP).
  const session = unsealSession(request.cookies.get(SESSION_COOKIE)?.value);
  const hasSession = Boolean(session);
  const hasTicket = verifyUploadTicket(containerId, request.headers.get("x-upload-ticket"));
  if (!hasSession && !hasTicket) {
    return NextResponse.json({ error: "Sem permissão: sessão expirada ou bilhete de envio inválido." }, { status: 401 });
  }
  const origin = request.headers.get("origin");
  if (!hasTicket && origin && origin !== request.nextUrl.origin) {
    return NextResponse.json({ error: "Origem não permitida." }, { status: 403 });
  }

  const body = (await request.json().catch(() => null)) as { parts?: unknown; size?: unknown; partSize?: unknown } | null;
  const parts = Array.isArray(body?.parts) ? (body.parts as unknown[]).filter((p): p is string => typeof p === "string") : [];
  const size = Number(body?.size);
  const partSize = Number(body?.partSize);
  const bucket = `${env.supabaseUrl}/storage/v1/object/public/posts/`;
  const valid =
    /^\d{5,30}$/.test(containerId) &&
    Number.isInteger(size) &&
    size > 0 &&
    size <= MAX_FILE &&
    Number.isInteger(partSize) &&
    partSize > 0 &&
    partSize <= MAX_PART &&
    parts.length === Math.ceil(size / partSize) &&
    // Só lê do nosso próprio armazenamento.
    parts.every((p) => p.startsWith(bucket) && !p.includes(".."));
  if (!valid) return NextResponse.json({ error: "Pedido inválido." }, { status: 400 });

  const { data: account } = await db()
    .from("accounts")
    .select("access_token_enc")
    .eq("owner", session?.owner ?? "admin") // o bilhete do MCP é do login principal
    .neq("status", "expired")
    .order("connected_at", { ascending: true })
    .limit(1)
    .maybeSingle<{ access_token_enc: string }>();
  if (!account) return NextResponse.json({ error: "Nenhuma conta do Instagram conectada." }, { status: 400 });

  const startedAt = Date.now();
  try {
    const result = await forwardStoredVideo(
      decryptSecret(account.access_token_enc),
      containerId,
      parts,
      partSize,
      size,
      Date.now() + 240_000,
    );
    const seconds = Math.round((Date.now() - startedAt) / 1000);
    console.log(
      `[agenda] entrega ${containerId}: ${result.complete ? "completa" : "parcial"} em ${seconds}s, ` +
        `${Math.round(result.offset / 1048576)} de ${Math.round(size / 1048576)} MB` +
        (result.retryAfterMs ? " (a Meta pediu para esperar: limite de pedidos)" : ""),
    );
    // Entregue: a Meta já guarda o vídeo. Apaga na hora as partes do nosso armazenamento.
    if (result.complete) {
      const paths = parts.map((p) => decodeURIComponent(p.slice(bucket.length).split("?")[0]));
      await db().storage.from("posts").remove(paths).catch(() => {});
    }
    return NextResponse.json(result);
  } catch (err) {
    const cause = err instanceof Error && err.cause instanceof Error ? ` (${err.cause.message})` : "";
    console.error("[agenda] envio para a Meta:", err instanceof Error ? err.message + cause : err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Falha no envio." }, { status: 502 });
  }
}
