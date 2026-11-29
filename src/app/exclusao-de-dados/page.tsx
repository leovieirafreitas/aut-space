import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage } from "@/components/legal-page";
import { LEGAL, legalEmail } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Exclusão de dados",
  description: "Como pedir a exclusão dos seus dados do Aut Space.",
};

export default function DataDeletionPage() {
  return (
    <LegalPage eyebrow="Documentos" title={<>Exclusão de <em>dados</em></>}>
      <h2>Se você conectou uma conta ao {LEGAL.product}</h2>
      <ol>
        <li>
          Remova o acesso do app na Meta. No Instagram: <strong>Configurações → Permissões do site → Apps e sites</strong>.
          No Facebook: <strong>Configurações → Integrações comerciais</strong>. Escolha o {LEGAL.product} e remova.
        </li>
        <li>
          Escreva para <strong>{legalEmail()}</strong> com o assunto <strong>Exclusão de dados</strong> e o @ da conta.
        </li>
        <li>
          Apagamos a conta, o token de acesso e os dados ligados a ela (posts, comentários, mensagens, contatos e
          métricas) em até 30 dias. Você recebe a confirmação por e-mail.
        </li>
      </ol>

      <h2>Se você comentou ou mandou mensagem para uma conta que usa o {LEGAL.product}</h2>
      <p>
        Escreva para <strong>{legalEmail()}</strong> com o seu @ e a conta com que você interagiu. Apagamos os seus
        comentários, mensagens e dados de contato do nosso banco em até 30 dias e confirmamos por e-mail.
      </p>

      <h2>O que acontece com os dados no Instagram</h2>
      <p>
        Apagar os dados no {LEGAL.product} não apaga posts, comentários nem mensagens que continuam no próprio
        Instagram. Para isso, use as opções do Instagram.
      </p>

      <p>
        Mais detalhes na <Link href="/privacidade">Política de Privacidade</Link>.
      </p>
    </LegalPage>
  );
}
