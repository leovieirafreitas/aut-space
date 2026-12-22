import { goTo } from "@/lib/redirect";
import { SESSION_COOKIE } from "@/lib/session";

/** Sai do painel. Só apaga a sessão; a conta continua conectada e o token continua salvo. */
export async function POST() {
  const response = goTo("/", 303);
  response.cookies.delete({ name: SESSION_COOKIE, path: "/" });
  return response;
}
