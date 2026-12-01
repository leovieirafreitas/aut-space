import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import { runAutomations, watchFollowGates } from "@/lib/engine";
import { runPublisher } from "@/lib/publisher";

export const maxDuration = 60;

/**
 * Roda a Agenda (Fase 2) e os gatilhos (Fase 1). Chamado a cada 10 segundos pelo pg_cron do Supabase,
 * com "Authorization: Bearer <CRON_SECRET>" guardado no Vault.
 * A Agenda vem primeiro: um post publicado agora já sai com o gatilho ligado.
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
    // O direct (story, "Já segui") é conferido a cada 2 s durante toda a rodada, em paralelo com a leitura dos comentários.
    const [report, fastGateRounds] = await Promise.all([runAutomations(), watchFollowGates(startedAt + 9_500)]);
    if (report.errors.length > 0 || report.failed > 0) {
      console.error("[gatilhos] execução com problemas:", { failed: report.failed, errors: report.errors });
    }
    console.log(`[gatilhos] rodada em ${((Date.now() - startedAt) / 1000).toFixed(1)}s: ${report.automations} fluxos, ${report.sent} directs`);
    return NextResponse.json({ ...report, publisher, fastGateRounds, publisherMs, totalMs: Date.now() - startedAt });
  } catch (err) {
    console.error("[gatilhos] erro:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "falha ao rodar os gatilhos" }, { status: 500 });
  }
}
