import "server-only";
import { NextResponse, type NextRequest } from "next/server";

/*
  Atrás do proxy do servidor próprio, request.url diz "https://localhost:80": não serve para montar endereço nem para
  conferir de onde veio o pedido. O endereço de verdade está no cabeçalho Host.
*/

/** Leva para uma página do painel. O caminho vai relativo e o navegador completa com o endereço em que ele está. */
export function goTo(path: string, status: 303 | 307 = 307): NextResponse {
  return new NextResponse(null, { status, headers: { Location: path } });
}

/** O pedido saiu de uma página do próprio painel? Sem Origin não veio de uma página de outro site. */
export function isSameSite(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  return URL.canParse(origin) && new URL(origin).host === host;
}
