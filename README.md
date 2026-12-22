# Aut Space

Automação do Instagram feita direto na API oficial da Meta, sem intermediário:
comentário vira direct, posts agendados, contatos e dados.

O storyboard do produto está em [`storyboard.html`](storyboard.html).

## O que já existe (Fase 0 · conexão)

- **Login unificado da Meta** (Instagram API with Unified Login): a pessoa entra com Instagram ou Facebook na tela oficial e escolhe quais contas profissionais compartilhar. Não precisa de Página do Facebook. O state protege contra CSRF.
- **Token da empresa**: o login devolve um token de usuário do sistema do portfólio (BISU), que pode não vencer. Ele é salvo **criptografado (AES-256-GCM)** na tabela `accounts` do Supabase, e um login cobre todas as contas escolhidas.
- **Conferência diária**: todo dia o app confere cada token na Meta (`debug_token`), guarda as permissões e a validade, atualiza seguidores e posts e marca as contas cujo token não vale mais.
- **Painel `/contas`**: mostra as contas conectadas, os números, o estado do token e as permissões concedidas.
- **Design system** igual ao do storyboard: preto puro, bordas finas, Instrument Serif, Geist e Geist Mono.

Cada login conecta até 3 contas do Instagram (`MAX_ACCOUNTS`, em `src/lib/accounts.ts`). A conta aberta no menu decide o que as telas mostram; as automações rodam em todas.

Remover uma conta (Contas → Remover) para as automações, cancela os posts agendados e apaga o token na hora. Fluxos, contatos e histórico ficam guardados por 28 dias (`KEEP_REMOVED_DAYS`) e voltam se a conta for conectada de novo; depois a rotina do servidor apaga tudo.

## Stack

Next.js 16 (App Router, TypeScript, Tailwind 4) · Supabase (Postgres e `pg_cron`) · servidor próprio com Docker (Easypanel) · Graph API (`graph.facebook.com`) via `fetch`, sem SDK de terceiros.

```
src/
  app/
    page.tsx                         entrada com "Entrar com Instagram"
    (painel)/contas/page.tsx         contas conectadas
    api/auth/instagram/route.ts      começa o login unificado
    api/auth/instagram/callback/     volta da Meta: token, contas, perfis, salva
    api/auth/logout/                 sai do painel
    api/cron/run-automations/        o robô: Agenda, gatilhos e cuidados de rotina (chamado pelo banco)
    api/cron/sync-accounts/          conferência do dia, para chamar à mão
    api/webhooks/instagram/          avisos na hora da Meta (comentário e direct)
  lib/
    instagram.ts                     cliente da Graph API (login, debug_token, contas, perfil)
    accounts.ts                      leitura e escrita das contas + conferência diária
    engine.ts                        regras dos gatilhos, a leitura (rede de segurança) e a fila
    webhook.ts · instant.ts          lê os avisos da Meta e atende na hora, com as mesmas regras
    lanes.ts                         uma fila por pessoa, para os dois caminhos não se atropelarem
    notified.ts                      os avisos estão chegando? é o que decide o ritmo da leitura
    maintenance.ts                   cuidados de rotina (avisos ligados, tokens, dados, faxina)
    crypto.ts                        AES-256-GCM e HMAC
    session.ts                       cookie de sessão assinado
supabase/migrations/                 SQL do banco
```

## Por que login unificado

Em apps novos, o painel da Meta mostra: *"A configuração da API com login do Instagram não está disponível para apps mais recentes. Seu app usa a configuração da API com login unificado."* A documentação recomenda o login unificado para integrações novas, e os recursos novos da API só saem nele. Comparado com o login do Instagram, muda isto:

| | Login do Instagram (antigo) | Login unificado (atual) |
| --- | --- | --- |
| Tela de login | instagram.com, com `scope` | facebook.com/dialog/oauth, com `config_id` (Instagram ou Facebook) |
| Token | usuário, 60 dias, precisa renovar | usuário do sistema da empresa (BISU), pode não vencer |
| API | `graph.instagram.com` | `graph.facebook.com` |
| Permissões | `instagram_business_*` | `instagram_basic`, `instagram_manage_*`, `instagram_content_publish` |
| Página do Facebook | não precisa | não precisa |

## Passo a passo para ligar

### 1. App na Meta

App atual: **aut-space**, ID `1886549295673557`. É do tipo Empresa, ligado ao portfólio da empresa, com o caso de uso `INSTAGRAM_BUSINESS`.

1. Crie o app em [developers.facebook.com/apps/creation](https://developers.facebook.com/apps/creation/), marcando o caso de uso **Gerenciar mensagens e conteúdo no Instagram**. Ligue o app a um portfólio empresarial. Um app do tipo Consumidor não tem a API do Instagram, e o tipo não muda depois de criado.
2. Abra **Casos de uso → Gerenciar mensagens e conteúdo no Instagram → Personalizar → API setup with Unified login**.
3. Em **1. Configure seu app**, clique em **Criar nova configuração**:
   - **Token de acesso**: token de usuário do sistema. **Expiração**: **Nunca**.
   - **Ativos**: conta do Instagram. A conta de anúncios é opcional.
   - **Permissões**: `instagram_basic`, `instagram_content_publish`, `instagram_manage_comments`, `instagram_manage_messages` e **`instagram_manage_insights`**, essa última para as métricas da Fase 3.
   - Salve e copie o **ID da configuração** para `META_LOGIN_CONFIG_ID`.
4. Em **URL de redirecionamento**, adicione `https://localhost:3000/api/auth/instagram/callback` e salve. Em produção, adicione também `https://SEU-DOMINIO/api/auth/instagram/callback`.
5. Em **Configurações do app → Básico**, copie a **Chave secreta do aplicativo** para `META_APP_SECRET`.
6. Para testar no modo de desenvolvimento, quem faz o login precisa ter uma função no app (admin ou testador) e controle total do portfólio. Se preferir, adicione as contas como **Testador do Instagram** em **Funções do app**.

Com o app em modo de desenvolvimento, o acesso padrão já atende às contas da sua própria empresa. Não precisa de App Review nesta fase.

Nesta pasta, o Claude Code também tem o MCP oficial da Meta, `meta-devtools` (Meta Social Technologies). Ele lê os apps e os casos de uso, cria apps e gerencia webhooks.

### 2. Supabase

**Já feito** no projeto `aut-space` (ref `umxitosqtftubzxvifsg`): as migrations de [`supabase/migrations/`](supabase/migrations/) estão aplicadas, e a URL e a chave secreta já estão no `.env.local`.

Para montar em outro projeto, rode os arquivos de `supabase/migrations/` em ordem no **SQL Editor** e copie a **URL** e a **chave secreta** (Project Settings → API) para o `.env.local`.

Nesta pasta, o Claude Code também tem o MCP `supabase-aut-space`, presa só a esse projeto.

### 3. Variáveis

O `.env.local` já vem com `META_APP_ID`, o Supabase e os segredos (`TOKEN_ENCRYPTION_KEY`, `SESSION_SECRET`, `CRON_SECRET`) preenchidos. Falta preencher:

| Variável | Onde pegar |
| --- | --- |
| `META_APP_SECRET` | Passo 1.5 |
| `META_LOGIN_CONFIG_ID` | Passo 1.3 |

Atenção: se o `TOKEN_ENCRYPTION_KEY` mudar, os tokens salvos não abrem mais e as contas precisam entrar de novo.

### 4. Rodar

```bash
npm install
npm run dev:https
```

Abra `https://localhost:3000` e clique em **Entrar com Instagram**. O `dev:https` cria um certificado local, porque a Meta exige HTTPS na URL de retorno.

### 5. Produção (servidor próprio, Easypanel)

O app roda num serviço do Easypanel, montado pelo [`Dockerfile`](Dockerfile) a partir da `main` deste repositório. Um push não publica sozinho: depois dele, clique em **Implantar** no serviço (ou chame `deployAppService` pela API do Easypanel).

As chaves ficam nas variáveis do serviço, nunca na imagem. São as mesmas do `.env.local`, com `APP_URL` igual ao endereço do servidor, sem barra no fim.

URLs para o painel da Meta:

| Campo na Meta | URL |
| --- | --- |
| URL de redirecionamento (configuração do login) | `https://SEU-DOMINIO/api/auth/instagram/callback` |
| Domínios do aplicativo | `SEU-DOMINIO` |
| URL da Política de Privacidade | `https://SEU-DOMINIO/privacidade` |
| URL dos Termos de Serviço | `https://SEU-DOMINIO/termos` |
| Exclusão de dados (URL de instruções) | `https://SEU-DOMINIO/exclusao-de-dados` |
| Ícone do app | [`public/brand/aut-space-icon-1024.png`](public/brand/aut-space-icon-1024.png) |

Quem chama o robô é o banco: o `pg_cron` roda `public.engine_tick()`, que chama `/api/cron/run-automations` uma vez por minuto (a cada 30 s quando há movimento) com o `CRON_SECRET` guardado no Vault. Cada chamada só faz o que estiver na hora, e quase sempre não fala com a Meta. De carona nessa chamada vão os cuidados de rotina ([`maintenance.ts`](src/lib/maintenance.ts)): de hora em hora, conferir se os avisos na hora continuam ligados; todo dia às 6h de Brasília, conferir o acesso das contas, atualizar os dados e limpar o armazenamento.

Para fazer a conferência do dia manualmente:

```bash
curl -H "Authorization: Bearer $CRON_SECRET" https://SEU-DOMINIO/api/cron/sync-accounts
```

### 6. Avisos na hora (webhooks)

Com os webhooks, a Meta avisa cada comentário e cada direct, e a pessoa é atendida em segundos. A leitura continua como rede de segurança: ela pega o que a Meta não avisou ou o que chegou com o servidor fora do ar.

- **Ritmo da leitura**: com os avisos chegando, a cada 5 minutos. Sem eles, o direct a cada 30 segundos e os comentários a cada minuto. Se a leitura achar alguém que a Meta não avisou, volta ao ritmo rápido por 6 horas.
- **Fila**: quem não pode ser atendido na hora (700 respostas por hora, pausa pedida pela Meta, falha passageira) espera na fila e é atendido por ordem de chegada. Quando a Meta falha, a espera entre as tentativas dobra (1, 2, 4… até 30 minutos). A fila é o próprio registro em `automation_runs`, com `dm_status = 'pending'` e o motivo em `dm_error`. No painel aparece como "na fila".
- **Pausa**: quando a Meta pede para esperar, o app para de falar com ela até o prazo. Os comentários vão para a fila e os toques em "Já segui" ficam gravados.

Para ligar:

- **Endereço**: `https://SEU-DOMINIO/api/webhooks/instagram`, sem barra no fim (com barra, a Meta recebe um redirecionamento e desiste).
- **Campos**: `comments` e `messages`, com **Include Values** ligado.
- **Senha de verificação**: sai do `SESSION_SECRET`, não precisa de variável nova. Para ver a sua: `node --env-file=.env.local -e 'console.log(require("crypto").createHmac("sha256",process.env.SESSION_SECRET).update("webhook:instagram").digest("base64url"))'`.
- **Assinatura**: todo aviso vem assinado com a chave secreta do app (`META_APP_SECRET`). Sem assinatura válida, é recusado.
- **Por conta**: cada conta conectada também precisa ligar os avisos (`POST /{conta}/subscribed_apps`). O app faz isso ao conectar e confere de hora em hora, porque a Meta desliga os avisos do direct quando o servidor passa cerca de 1 hora sem responder.

Os avisos de verdade só chegam com o app **publicado** na Meta e com acesso avançado a comentários e mensagens.

## Próximas fases

Gatilhos, Agenda, Dados e a aprovação na Meta (dezembro de 2026) já saíram do papel. Faltam:

1. **Capturar e-mail no direct** e **palavra-chave no direct**: os dois modelos marcados como "Em breve".
2. **Outras contas**: até 3 por login, em Contas → Conectar outra conta.
