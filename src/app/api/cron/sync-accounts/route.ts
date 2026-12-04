import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import { syncAccounts } from "@/lib/accounts";
import { cleanupStorage } from "@/lib/agenda";
import { refreshDashboards } from "@/lib/insights";

export const maxDuration = 60;

/**
 * Cron diário (vercel.json): confere cada token na Meta, marca os que não valem mais
 * e atualiza seguidores, foto e posts. Protegido pelo CRON_SECRET; a Vercel manda
 * "Authorization: Bearer <CRON_SECRET>" sozinha quando a variável existe.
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
    const report = await syncAccounts();
    if (report.failed.length > 0 || report.expired.length > 0) {
      console.error("[cron] contas com problema:", { expired: report.expired, failed: report.failed });
    }
    // Atualiza também os números da tela Dados, para abrir sempre com os dados do dia.
    let dados: number | string;
    try {
      dados = await refreshDashboards({ all: true });
    } catch (err) {
      dados = err instanceof Error ? err.message : "falha";
      console.error("[cron] dados:", dados);
    }
    // Faxina do armazenamento: apaga mídias de posts já resolvidos e sobras com mais de 24 h.
    let faxina: number | string;
    try {
      faxina = await cleanupStorage();
    } catch (err) {
      faxina = err instanceof Error ? err.message : "falha";
      console.error("[cron] faxina:", faxina);
    }
    return NextResponse.json({ ...report, dados, faxina });
  } catch (err) {
    console.error("[cron] erro:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "falha ao conferir as contas" }, { status: 500 });
  }
}
