import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import { runAutomations } from "@/lib/engine";

export const maxDuration = 60;

/**
 * Roda os gatilhos (Fase 1). Chamado a cada minuto pelo pg_cron do Supabase,
 * com "Authorization: Bearer <CRON_SECRET>" guardado no Vault.
 */
export async function GET(request: NextRequest) {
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
    const report = await runAutomations();
    if (report.errors.length > 0 || report.failed > 0) {
      console.error("[gatilhos] execução com problemas:", { failed: report.failed, errors: report.errors });
    }
    return NextResponse.json(report);
  } catch (err) {
    console.error("[gatilhos] erro:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "falha ao rodar os gatilhos" }, { status: 500 });
  }
}
