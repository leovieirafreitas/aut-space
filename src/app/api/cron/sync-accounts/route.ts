import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import { dailyCheck } from "@/lib/maintenance";

export const maxDuration = 60;

/**
 * Faz na hora a conferência do dia: acesso de cada conta na Meta, tela Dados e faxina do armazenamento.
 * Todo dia ela roda sozinha (maintenance.ts); esta rota serve para chamar à mão, com o CRON_SECRET.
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
    return NextResponse.json(await dailyCheck());
  } catch (err) {
    console.error("[rotina] erro:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "falha ao conferir as contas" }, { status: 500 });
  }
}
