# Aut Space

Automação do Instagram feita direto na API oficial da Meta, sem intermediário:
comentário vira direct, posts agendados, contatos e dados.

O storyboard do produto está em [`storyboard.html`](storyboard.html).

## O que já existe (Fase 0 · conexão)

- **Login unificado da Meta** (Instagram API with Unified Login): a pessoa entra com Instagram ou Facebook na tela oficial e escolhe quais contas profissionais compartilhar. Não precisa de Página do Facebook. O state protege contra CSRF.
- **Token da empresa**: o login devolve um token de usuário do sistema do portfólio (BISU), que pode não vencer. Ele é salvo **criptografado (AES-256-GCM)** na tabela `accounts` do Supabase, e um login cobre todas as contas escolhidas.
- **Conferência diária**: um cron confere cada token na Meta (`debug_token`), guarda as permissões e a validade, atualiza seguidores e posts e marca as contas cujo token não vale mais.
- **Painel `/contas`**: mostra as contas conectadas, os números, o estado do token e as permissões concedidas.
- **Design system** igual ao do storyboard: preto puro, bordas finas, Instrument Serif, Geist e Geist Mono.

Só podem entrar no painel as contas listadas em `ALLOWED_IG_USERNAMES`.

## Stack

Next.js 16 (App Router, TypeScript, Tailwind 4) · Supabase (Postgres) · Vercel (hospedagem + cron) · Graph API (`graph.facebook.com`) via `fetch`, sem SDK de terceiros.

```
src/
  app/
    page.tsx                         entrada com "Entrar com Instagram"
    (painel)/contas/page.tsx         contas conectadas
    api/auth/instagram/route.ts      começa o login unificado
    api/auth/instagram/callback/     volta da Meta: token, contas, perfis, salva
    api/auth/logout/                 sai do painel
    api/cron/sync-accounts/          confere tokens e atualiza perfis (cron diário)
  lib/
    instagram.ts                     cliente da Graph API (login, debug_token, contas, perfil)
    accounts.ts                      leitura e escrita das contas + conferência diária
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
| `ALLOWED_IG_USERNAMES` | Os @ que podem entrar, separados por vírgula, sem @ |

Atenção: se o `TOKEN_ENCRYPTION_KEY` mudar, os tokens salvos não abrem mais e as contas precisam entrar de novo.

### 4. Rodar

```bash
npm install
npm run dev:https
```

Abra `https://localhost:3000` e clique em **Entrar com Instagram**. O `dev:https` cria um certificado local, porque a Meta exige HTTPS na URL de retorno.

### 5. Produção (Vercel)

**No ar em [aut-space.vercel.app](https://aut-space.vercel.app).** O projeto `aut-space` fica no time "Leonardo Freitas' projects" e está ligado a este repositório: cada push na `main` publica sozinho.

As variáveis de produção já estão na Vercel, com os segredos marcados como sensíveis. `ALLOWED_IG_USERNAMES` ainda falta.

URLs para o painel da Meta:

| Campo na Meta | URL |
| --- | --- |
| URL de redirecionamento (configuração do login) | `https://aut-space.vercel.app/api/auth/instagram/callback` |
| Domínios do aplicativo | `aut-space.vercel.app` |
| URL da Política de Privacidade | `https://aut-space.vercel.app/privacidade` |
| URL dos Termos de Serviço | `https://aut-space.vercel.app/termos` |
| Exclusão de dados (URL de instruções) | `https://aut-space.vercel.app/exclusao-de-dados` |
| Ícone do app | [`public/brand/aut-space-icon-1024.png`](public/brand/aut-space-icon-1024.png) |

O `vercel.json` agenda `/api/cron/sync-accounts` todo dia às 9h UTC. A Vercel envia o `CRON_SECRET` sozinha.

Para testar a conferência manualmente:

```bash
curl -H "Authorization: Bearer $CRON_SECRET" https://SEU-DOMINIO/api/cron/sync-accounts
```

## Próximas fases

1. **Gatilhos**: comentário com palavra-chave → direct privado + resposta pública. Os comentários são lidos a cada minuto, porque os webhooks de comentário exigem acesso avançado.
2. **Agenda**: upload no Supabase Storage, container + publish, agendador próprio.
3. **Dados**: insights diários por post e por conta.
4. **Aprovação na Meta** (em paralelo): verificação do negócio, App Review, modo Live e webhooks em tempo real.
