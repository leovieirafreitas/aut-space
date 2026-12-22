import { after, type NextRequest } from "next/server";
import { safeEqual } from "@/lib/crypto";
import { attendNotices } from "@/lib/instant";
import { readNotices, signatureIsValid, webhookVerifyToken } from "@/lib/webhook";

export const maxDuration = 60;

/** Um aviso traz no máximo 1.000 novidades; passa longe disto. Protege a memória do servidor. */
const MAX_BYTES = 4 * 1024 * 1024;

/** A Meta confere o endereço ao cadastrar: manda a senha combinada e espera o "challenge" de volta. */
export function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const challenge = params.get("hub.challenge");
  const known = safeEqual(params.get("hub.verify_token") ?? "", webhookVerifyToken());
  if (params.get("hub.mode") !== "subscribe" || !challenge || !known) return plain("não autorizado", 403);
  return plain(challenge, 200);
}

/**
 * Avisos na hora: comentário novo ou mensagem no direct. Só vale com a assinatura da Meta.
 * Responde 200 na hora (ela espera no máximo 5 s, e desliga os avisos de quem fica 1 hora falhando) e atende depois.
 */
export async function POST(request: NextRequest) {
  const receivedAt = Date.now();
  // Quem desliga no meio do envio também cai aqui (sem isso, cada desistência viraria um erro no log).
  const raw = await readBody(request).catch(() => null);
  if (!raw) return plain("grande demais ou incompleto", 413);
  if (!signatureIsValid(raw, request.headers.get("x-hub-signature-256"))) {
    noteRefusal();
    return plain("assinatura inválida", 403);
  }

  let notices: ReturnType<typeof readNotices> = [];
  try {
    notices = readNotices(JSON.parse(raw.toString("utf8")));
  } catch (err) {
    // Repetir o mesmo aviso não resolveria: aceita, registra, e a leitura cobre.
    console.error("[na hora] aviso ilegível:", err instanceof Error ? err.message : err);
  }
  if (notices.length > 0) after(() => attendNotices(notices, receivedAt));
  return plain("ok", 200);
}

/** Fecha a conexão ao responder: com ela aberta, o servidor não consegue desligar direito num deploy e é morto no meio. */
const plain = (body: string, status: number) =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", Connection: "close" } });

/** Corpo do pedido em bytes, ou null se passar do limite. */
async function readBody(request: NextRequest): Promise<Buffer | null> {
  if (Number(request.headers.get("content-length")) > MAX_BYTES) return null;
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    size += part.value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(part.value);
  }
  return Buffer.concat(chunks);
}

/** O endereço é público: registra as recusas no máximo uma vez por minuto, para ninguém encher o log. */
let refusalLoggedAt = 0;
function noteRefusal() {
  if (Date.now() - refusalLoggedAt < 60_000) return;
  refusalLoggedAt = Date.now();
  console.warn("[na hora] aviso recusado: a assinatura não é da Meta (ou o META_APP_SECRET está errado).");
}
