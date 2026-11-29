/*
  Quem responde pelo Aut Space nas páginas de privacidade, termos e exclusão de dados.
  Preencha antes de publicar: a Meta exige esses links para tirar o app do modo de desenvolvimento.
*/
export const LEGAL = {
  product: "Aut Space",
  /** Nome completo ou razão social de quem opera o app. */
  controller: "" as string,
  /** CNPJ ou CPF (opcional). */
  document: "" as string,
  /** E-mail para pedidos de privacidade e exclusão de dados. */
  email: "" as string,
  updatedAt: "29 de novembro de 2026",
};

export const legalController = () => LEGAL.controller || "[nome ou razão social a definir]";
export const legalEmail = () => LEGAL.email || "[e-mail de privacidade a definir]";
