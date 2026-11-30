import "server-only";
import { safeEqual, sign } from "./crypto";

/*
  Bilhete temporário de envio: deixa quem tem o bilhete mandar pedaços de vídeo para UM container específico,
  por 2 horas, sem login no painel. É o que o Claude usa (pelo MCP) para enviar um arquivo do computador.
*/

const TTL_SECONDS = 2 * 60 * 60;

export function createUploadTicket(containerId: string): string {
  const exp = Math.floor(Date.now() / 1000) + TTL_SECONDS;
  return `${exp}.${sign(`upload:${containerId}:${exp}`)}`;
}

export function verifyUploadTicket(containerId: string, ticket: string | null): boolean {
  if (!ticket) return false;
  const [exp, signature] = ticket.split(".");
  if (!exp || !signature || !/^\d+$/.test(exp) || Number(exp) * 1000 < Date.now()) return false;
  try {
    return safeEqual(signature, sign(`upload:${containerId}:${exp}`));
  } catch {
    return false;
  }
}
