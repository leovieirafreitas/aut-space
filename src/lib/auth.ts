import "server-only";
import { redirect } from "next/navigation";
import { getSession, type Session } from "./session";

/** Para páginas e Server Actions do painel: sem sessão válida, volta para a entrada. */
export async function requireSession(): Promise<Session> {
  const session = await getSession();
  if (!session) redirect("/entrar");
  return session;
}

/** Só o login principal. O analista da Meta volta para o início (ex.: Integrações, que cria chaves do MCP). */
export async function requireAdmin(): Promise<Session> {
  const session = await requireSession();
  if (session.owner !== "admin") redirect("/inicio");
  return session;
}
