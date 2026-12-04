import { NextResponse, type NextRequest } from "next/server";
import { verifyApiToken } from "@/lib/api-tokens";
import { mcpHandler } from "@/lib/mcp-server";
import { runAsOwner } from "@/lib/owner";

export const maxDuration = 60;

/**
 * Servidor MCP do Aut Space: /api/mcp/<chave>.
 * A chave vai no endereço porque os conectores personalizados do Claude não aceitam cabeçalho fixo.
 * Chaves são criadas e revogadas em Integrações; no banco fica só o hash.
 */
async function handle(request: NextRequest, ctx: RouteContext<"/api/mcp/[token]">) {
  const { token } = await ctx.params;
  if (!(await verifyApiToken(token))) {
    return NextResponse.json({ error: "Chave inválida ou revogada." }, { status: 401 });
  }
  // As chaves do MCP são criadas pelo login principal: o MCP enxerga só as contas dele.
  return runAsOwner("admin", () => mcpHandler(request));
}

export { handle as GET, handle as POST, handle as DELETE };
