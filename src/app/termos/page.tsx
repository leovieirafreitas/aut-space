import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage } from "@/components/legal-page";
import { LEGAL, legalController, legalEmail } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Termos de Serviço",
  description: "Regras de uso do Aut Space, a automação do Instagram feita na API oficial da Meta.",
};

export default function TermsPage() {
  return (
    <LegalPage eyebrow="Documentos" title={<>Termos de <em>serviço</em></>}>
      <h2>O serviço</h2>
      <p>
        O {LEGAL.product}, operado por <strong>{legalController()}</strong>, automatiza contas profissionais do
        Instagram por meio das APIs oficiais da Meta. Ele responde comentários, envia mensagens diretas, publica posts
        agendados e mostra métricas. Ao conectar uma conta, você aceita estes termos e a{" "}
        <Link href="/privacidade">Política de Privacidade</Link>.
      </p>

      <h2>Uso permitido</h2>
      <ul>
        <li>Conecte apenas contas que você administra ou que autorizaram você a gerenciá-las.</li>
        <li>
          Envie mensagens só para quem interagiu com a sua conta. O {LEGAL.product} não faz mensagens em massa
          para quem não pediu.
        </li>
        <li>Respeite as Diretrizes da Comunidade do Instagram e os Termos da Plataforma da Meta.</li>
        <li>Não use o serviço para spam, golpes, conteúdo ilegal ou para coletar dados de terceiros.</li>
      </ul>

      <h2>Limites da Meta</h2>
      <p>
        A Meta define limites de uso: quantidade de publicações por dia, mensagens por hora e prazos para responder
        comentários. O {LEGAL.product} segue esses limites e pode pausar automações para respeitá-los. Mudanças nas
        APIs da Meta podem alterar ou interromper funções sem aviso prévio.
      </p>

      <h2>Responsabilidades</h2>
      <p>
        Você é responsável pelo conteúdo das suas publicações, respostas e mensagens automáticas. O serviço é
        oferecido como está, sem garantia de funcionamento contínuo. Podemos suspender o acesso de quem violar estes
        termos ou as regras da Meta.
      </p>

      <h2>Encerramento</h2>
      <p>
        Você pode desconectar suas contas a qualquer momento. Os dados são apagados conforme a{" "}
        <Link href="/exclusao-de-dados">página de exclusão de dados</Link>.
      </p>

      <h2>Contato</h2>
      <p>
        Dúvidas sobre estes termos: <strong>{legalEmail()}</strong>.
      </p>
    </LegalPage>
  );
}
