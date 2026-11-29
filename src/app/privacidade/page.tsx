import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage } from "@/components/legal-page";
import { LEGAL, legalController, legalEmail } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Política de Privacidade",
  description: "Como o Aut Space coleta, usa, guarda e apaga dados das contas do Instagram conectadas.",
};

export default function PrivacyPage() {
  return (
    <LegalPage eyebrow="Documentos" title={<>Política de <em>privacidade</em></>}>
      <h2>Quem somos</h2>
      <p>
        O {LEGAL.product} é uma ferramenta de automação para contas profissionais do Instagram. Ele responde
        comentários, envia mensagens diretas que as pessoas pediram ao comentar, publica posts agendados e mostra
        métricas. Quem opera o app e responde pelos dados é <strong>{legalController()}</strong>
        {LEGAL.document ? ` (${LEGAL.document})` : ""}. Contato de privacidade: <strong>{legalEmail()}</strong>.
      </p>
      <p>
        O {LEGAL.product} usa somente as APIs oficiais da Meta e segue os Termos da Plataforma da Meta. Não usamos
        intermediários para acessar o Instagram.
      </p>

      <h2>Que dados tratamos</h2>
      <p>Das contas profissionais do Instagram que você conecta, com a sua autorização no login da Meta:</p>
      <ul>
        <li>ID da conta, nome de usuário, nome e foto de perfil;</li>
        <li>números públicos da conta: seguidores, seguindo e quantidade de posts;</li>
        <li>as permissões que você concedeu e o token de acesso, sempre guardado criptografado;</li>
        <li>posts, comentários, mensagens e métricas das suas contas, quando você usa essas funções.</li>
      </ul>
      <p>
        Das pessoas que interagem com as suas contas: o identificador fornecido pela Meta, o nome de usuário e o
        texto do comentário ou da mensagem. Esses dados servem só para responder conforme as regras que o dono da
        conta definiu.
      </p>

      <h2>Para que usamos</h2>
      <ul>
        <li>responder comentários e enviar a mensagem direta que a pessoa pediu ao comentar;</li>
        <li>publicar os posts que você agendou;</li>
        <li>mostrar métricas e o histórico das automações no seu painel;</li>
        <li>manter a conexão funcionando, conferindo o token na Meta todos os dias.</li>
      </ul>
      <p>
        Não vendemos dados, não os usamos para publicidade e não os compartilhamos com terceiros, além dos
        fornecedores que hospedam o serviço.
      </p>

      <h2>Onde e como guardamos</h2>
      <p>
        Os dados ficam num banco de dados no Supabase. O app roda na Vercel. Os tokens de acesso são criptografados
        com AES-256-GCM e só o servidor consegue abri-los. O acesso ao painel fica restrito às contas autorizadas.
      </p>

      <h2>Por quanto tempo</h2>
      <p>
        Guardamos os dados enquanto a conta estiver conectada. Quando você desconecta o app ou pede a exclusão,
        apagamos os dados da conta em até 30 dias.
      </p>

      <h2>Seus direitos</h2>
      <p>
        Pela Lei Geral de Proteção de Dados (LGPD), você pode pedir acesso, correção, portabilidade ou exclusão dos
        seus dados e revogar o consentimento a qualquer momento. Escreva para <strong>{legalEmail()}</strong> ou
        siga os passos em <Link href="/exclusao-de-dados">Exclusão de dados</Link>.
      </p>

      <h2>Mudanças nesta política</h2>
      <p>
        Se esta política mudar, a data no topo da página é atualizada. Mudanças importantes são avisadas no painel.
      </p>
    </LegalPage>
  );
}
