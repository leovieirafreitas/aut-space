/*
  Regras puras do gatilho (sem banco e sem Meta): normalizar texto, achar a palavra-chave
  e montar a mensagem. Ficam separadas para serem testadas sozinhas.
*/

/** Minúsculas e sem acento: "QUÉRO" → "quero". */
export function normalize(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Devolve a primeira palavra-chave que aparece no comentário como palavra inteira
 * (sem diferenciar maiúscula, minúscula ou acento), ou null.
 * "Quero o guia!" bate com "quero"; "queroo" e "requero" não batem.
 */
export function findKeyword(comment: string, keywords: string[]): string | null {
  const text = normalize(comment);
  for (const keyword of keywords) {
    const k = normalize(keyword);
    if (!k) continue;
    const pattern = new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegex(k)}(?:$|[^\\p{L}\\p{N}])`, "u");
    if (pattern.test(text)) return keyword;
  }
  return null;
}

/**
 * Limpa a lista de palavras digitada no formulário ("QUERO, guia., QUERO" → ["QUERO", "guia"]).
 * Só tira repetidas idênticas: "QUERO" e "quero" ficam as duas, do jeito que a pessoa digitou
 * (o disparo já ignora maiúscula, minúscula e acento).
 */
export function parseKeywords(input: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of input.split(/[,\n]/)) {
    // Tira # e pontuação das pontas: "#QUERO!" e "quero." viram "QUERO" e "quero".
    const keyword = raw.trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    if (!normalize(keyword) || seen.has(keyword)) continue;
    seen.add(keyword);
    result.push(keyword);
  }
  return result;
}

/** Troca {{username}} pelo @ de quem comentou (sem o @) e {{link}} pelo link do gatilho. */
export function renderTemplate(template: string, vars: { username: string | null; link?: string | null }): string {
  return template
    .replace(/\{\{\s*username\s*\}\}/gi, vars.username ?? "")
    .replace(/\{\{\s*link\s*\}\}/gi, vars.link ?? "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
