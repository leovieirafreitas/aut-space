import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { decryptSecret } from "@/lib/crypto";
import { uploadContainerChunk } from "@/lib/instagram";
import { SESSION_COOKIE, unsealSession } from "@/lib/session";
import { verifyUploadTicket } from "@/lib/upload-ticket";

export const maxDuration = 60;

/** Cada pedaço cabe no limite de corpo da Vercel (4,5 MB). */
const MAX_CHUNK = 4 * 1024 * 1024;
const MAX_FILE = 1024 * 1024 * 1024; // 1 GB, o teto da Meta para Reels

/**
 * Recebe um pedaço do vídeo do navegador e repassa direto para a Meta (upload retomável).
 * O arquivo não fica guardado no Aut Space, e o token do Instagram nunca vai para o navegador.
 */
export async function POST(request: NextRequest, ctx: RouteContext<"/api/agenda/upload/[containerId]">) {
  const { containerId } = await ctx.params;
  // Entra quem está logado no painel, ou quem tem o bilhete temporário daquele envio (Claude pelo MCP).
  const hasSession = Boolean(unsealSession(request.cookies.get(SESSION_COOKIE)?.value));
  const hasTicket = verifyUploadTicket(containerId, request.headers.get("x-upload-ticket"));
  if (!hasSession && !hasTicket) {
    return NextResponse.json({ error: "Sem permissão: sessão expirada ou bilhete de envio inválido." }, { status: 401 });
  }
  // Com sessão (cookie), só aceita chamada vinda do próprio painel.
  const origin = request.headers.get("origin");
  if (!hasTicket && origin && origin !== request.nextUrl.origin) {
    return NextResponse.json({ error: "Origem não permitida." }, { status: 403 });
  }

  const offset = Number(request.headers.get("x-offset"));
  const fileSize = Number(request.headers.get("x-file-size"));
  if (!/^\d{5,30}$/.test(containerId) || !Number.isInteger(offset) || !Number.isInteger(fileSize) || offset < 0 || fileSize <= 0 || fileSize > MAX_FILE) {
    return NextResponse.json({ error: "Pedido inválido." }, { status: 400 });
  }

  const chunk = await request.arrayBuffer();
  if (chunk.byteLength === 0 || chunk.byteLength > MAX_CHUNK || offset + chunk.byteLength > fileSize) {
    return NextResponse.json({ error: "Pedaço de tamanho inválido." }, { status: 400 });
  }

  const { data: account } = await db()
    .from("accounts")
    .select("access_token_enc")
    .neq("status", "expired")
    .order("connected_at", { ascending: true })
    .limit(1)
    .maybeSingle<{ access_token_enc: string }>();
  if (!account) return NextResponse.json({ error: "Nenhuma conta do Instagram conectada." }, { status: 400 });

  try {
    const result = await uploadContainerChunk(decryptSecret(account.access_token_enc), containerId, chunk, offset, fileSize);
    return NextResponse.json(result);
  } catch (err) {
    console.error("[agenda] envio para a Meta:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Falha no envio." }, { status: 502 });
  }
}
