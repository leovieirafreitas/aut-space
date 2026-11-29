import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE } from "@/lib/session";

/** Sai do painel. Só apaga a sessão; a conta continua conectada e o token continua salvo. */
export async function POST(request: NextRequest) {
  const response = NextResponse.redirect(new URL("/", request.url), 303);
  response.cookies.delete({ name: SESSION_COOKIE, path: "/" });
  return response;
}
