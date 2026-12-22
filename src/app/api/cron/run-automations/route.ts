import { NextResponse, after, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import { runAutomations } from "@/lib/engine";
import { runMaintenance } from "@/lib/maintenance";
import { runPublisher } from "@/lib/publisher";

export const maxDuration = 60;

/** Fecha a conexão ao responder: com ela aberta, o servidor não consegue desligar direito num deploy e é morto no meio. */
const CLOSE = { Connection: "close" };

/**
 * Roda a Agenda (Fase 2) e os gatilhos (Fase 1). Chamado pelo banco (pg_cron → public.engine_tick):
 * 1 vez por minuto, ou a cada 30 s quando há movimento (comentário, portão ou post na hora).
 * Leva "Authorization: Bearer <CRON_SECRET>", guardado no Vault.
 * A Agenda vem primeiro: um post publicado agora já sai com o gatilho ligado.
 * Depois da resposta vêm os cuidados de rotina, de hora em hora.
 */
export async function GET(request: NextRequest) {
  const startedAt = Date.now();
  const authorization = request.headers.get("authorization") ?? "";

  let expected: string;
  try {
    expected = `Bearer ${env.cronSecret}`;
  } catch {
    return NextResponse.json({ error: "CRON_SECRET não configurado" }, { status: 500 });
  }

  if (!safeEqual(authorization, expected)) {
    return NextResponse.json({ error: "não autorizado" }, { status: 401 });
  }
  after(runMaintenance);

  try {
    const publisherStart = Date.now();
    let publisher;
    try {
      publisher = await runPublisher();
      if (publisher.errors.length > 0) console.error("[agenda] problemas:", publisher.errors);
    } catch (err) {
      console.error("[agenda] erro:", err instanceof Error ? err.message : err);
      publisher = { error: "falha na agenda" };
    }
    const publisherMs = Date.now() - publisherStart;
    // O motor decide o que ler nesta rodada: a Meta limita os pedidos por hora do aplicativo.
    const report = await runAutomations();
    if (report.errors.length > 0 || report.failed > 0) {
      console.error("[gatilhos] execução com problemas:", { failed: report.failed, errors: report.errors });
    }
    console.log(`[gatilhos] rodada em ${((Date.now() - startedAt) / 1000).toFixed(1)}s: ${report.automations} fluxos, ${report.sent} directs, medidor da Meta em ${report.metaUsagePct ?? 0}%`);
    return NextResponse.json({ ...report, publisher, publisherMs, totalMs: Date.now() - startedAt }, { headers: CLOSE });
  } catch (err) {
    console.error("[gatilhos] erro:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "falha ao rodar os gatilhos" }, { status: 500, headers: CLOSE });
  }
}
