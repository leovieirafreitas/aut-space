# Análise do app na Meta: textos e roteiros

App: **aut-space** (ID 1886549295673557) · Portfólio: **Leonardo Jobs** (verificado) · Provedor de Tecnologia.

O pedido tem 6 permissões: `instagram_basic`, `instagram_manage_comments`, `instagram_manage_messages`, `instagram_content_publish`, `instagram_manage_insights` e `public_profile`.

Onde preencher: painel do app > Analisar > Análise do app > pedido "Não enviado" > Avançar.

Os textos para colar estão em inglês, porque o analista da Meta lê em inglês. As explicações para você estão em português.

---

## Antes de gravar

1. **Defina o login do analista.** Hoje o painel tem um login só, o seu (ADMIN_EMAIL), e com ele o analista veria todas as suas contas. Antes de enviar, eu crio um acesso separado para o analista. A senha vai só no formulário da Meta, nunca neste arquivo.
2. **Use uma conta de Instagram profissional de teste** com pelo menos um post. Ela precisa ter função de testador no app até a aprovação.
3. **Grave em inglês ou com legendas em inglês.** A Meta rejeita vídeo sem explicação. Uma legenda curta na tela já resolve.
4. **Mostre sempre o login.** Cada vídeo começa entrando no Aut Space e conectando o Instagram pelo botão "Conectar". Na tela da Meta, mostre as permissões sendo concedidas.
5. **Duração:** de 1 a 3 minutos por vídeo, em 1080p, sem cortes no meio da ação.

Dá para gravar um vídeo só e usar em todas as permissões. Mas vídeos separados são aprovados com mais facilidade.

---

## 1. instagram_basic

**Descreva como seu app usa esta permissão (colar):**

> Aut Space is a tool for Instagram professional accounts (creators and small businesses) to automate replies to comments and messages, schedule posts and view their own account metrics.
>
> We use instagram_basic to read the connected account's profile (username, name, profile picture, follower and media counts) and the list of its own posts and Reels (media id, caption, thumbnail, permalink and timestamp).
>
> This data is shown only to the account owner inside the Aut Space dashboard: the profile appears on the "Accounts" page, and the media list is used so the owner can pick which post or Reel an automation applies to. We do not show this data to anyone else and we do not sell or share it.

**Roteiro do vídeo:**
1. Abra sistems-aut-space.rumjhv.easypanel.host e entre no painel.
2. Vá em **Contas** e clique em **Conectar Instagram**. Mostre a tela de login da Meta e as permissões sendo aceitas.
3. De volta ao Aut Space, mostre o card da conta com foto, @usuário e seguidores.
4. Vá em **Modelos**, escolha "Mandar um link" e mostre a lista de posts e Reels da conta para escolher.

---

## 2. instagram_manage_comments

**Descreva como seu app usa esta permissão (colar):**

> The account owner creates an automation ("flow") for one of their own posts or Reels and defines one or more keywords, for example "LINK".
>
> We use instagram_manage_comments to read new comments on the owner's own media, so we can detect when a commenter writes the keyword. When it matches, Aut Space sends that person a single private reply with the content the owner configured (for example a link), and can optionally post a short public reply to the comment.
>
> Each person receives the automatic reply only once per flow. The owner can pause, edit or delete any flow at any time. Comment data is used only to run the owner's automations and to show the owner's activity history (who commented and whether a reply was sent).

**Roteiro do vídeo:**
1. No Aut Space, em **Modelos**, escolha "Mandar um link".
2. Escolha um post, defina a palavra-chave **LINK**, escreva a mensagem e o link e salve. Mostre o fluxo **Ativo**.
3. Em outro celular ou conta, comente **LINK** nesse post.
4. Mostre o comentário aparecendo no Instagram e, logo depois, a resposta pública (se estiver ligada).
5. No Aut Space, abra o fluxo e mostre a atividade registrada: comentário recebido e direct enviado.

---

## 3. instagram_manage_messages

**Descreva como seu app usa esta permissão (colar):**

> We use instagram_manage_messages for three user-initiated cases, always on the account owner's behalf:
>
> 1. Private reply to a comment: after someone comments the keyword chosen by the owner, we send one private reply to that commenter with the content the owner configured.
> 2. Story replies: when someone replies to the owner's Story, we read that reply and send the configured answer.
> 3. Follow-up button: the private reply can include a button such as "I followed". When the person taps it, we read that message and send the link the owner set up.
>
> Every message is a response to an action the person took (a comment, a Story reply or a button tap), and it is sent within the 24-hour window. We never send unsolicited or promotional messages, and each person receives at most one automatic message per flow, plus one reminder at most.

**Roteiro do vídeo:**
1. Continue do vídeo anterior: mostre na conta de quem comentou o **direct** que chegou com a mensagem e o link.
2. Mostre o modelo "Link só para seguidores": a pessoa recebe o botão **Já segui**, toca nele e recebe o link.
3. Mostre o fluxo "Resposta a story": responda a um story da conta de teste e mostre a resposta automática no direct.
4. No Aut Space, mostre em **Contatos** a pessoa registrada.

---

## 4. instagram_content_publish

**Descreva como seu app usa esta permissão (colar):**

> Aut Space lets the account owner schedule or publish their own posts and Reels.
>
> In the "Schedule" page the owner uploads a photo or video, writes the caption, optionally picks a Reel cover and chooses a date and time in their local time zone. At that time, Aut Space uses instagram_content_publish to create the media container and publish it to the owner's own account. The owner can also choose "Publish now".
>
> The uploaded file is deleted from our storage right after it is published, cancelled or fails. We only keep the history: caption, date and the link to the published post. We never publish anything that the owner did not create and schedule.

**Roteiro do vídeo:**
1. No Aut Space, vá em **Agenda** e clique em **Novo post**.
2. Envie um vídeo vertical, escreva a legenda, escolha a capa e marque **Publicar agora** (ou agende para 2 minutos depois).
3. Mostre o post na agenda com o status mudando para **Publicado**.
4. Clique no link do post e mostre o Reel publicado no Instagram.

---

## 5. instagram_manage_insights

**Descreva como seu app usa esta permissão (colar):**

> We use instagram_manage_insights to show the account owner the metrics of their own account and posts inside the "Data" page of the Aut Space dashboard: views, reach, interactions, new followers and per-post performance, for the last 7, 30 or 90 days.
>
> This helps the owner see whether the posts that run automations are performing well. The metrics are stored only to show the history to the same owner, and are never shared with other users or third parties.

**Roteiro do vídeo:**
1. No Aut Space, vá em **Dados**.
2. Clique em **Atualizar dados** e mostre os números carregando.
3. Mostre os gráficos e a troca de período (7, 30 e 90 dias).
4. Mostre a tela **Início** com o resumo dos últimos 7 dias.

---

## 6. public_profile

Essa permissão não pede texto nem vídeo, só a confirmação do uso permitido. Se aparecer um campo de texto, use:

> We use public_profile only to identify the person who logs in with Facebook Login for Business, so we can link the Instagram account they choose to their Aut Space dashboard.

---

## Tratamento de dados

Respostas sugeridas para o questionário. Confira cada uma: o que você declara aqui tem valor legal.

| Pergunta | Resposta sugerida |
|---|---|
| Você tem operadores de dados ou prestadores de serviço com acesso aos Dados da Plataforma? | **Sim.** Supabase (banco de dados), o provedor do servidor onde o app roda (hospedagem) e Cloudflare (armazenamento temporário de vídeos para publicação). |
| Quem é a entidade responsável pelos dados? | A empresa do portfólio **Leonardo Jobs**, a mesma da verificação, com o mesmo nome e CNPJ. |
| Em quais países os dados são tratados? | Estados Unidos (Supabase e Cloudflare), Brasil (empresa) e o país do servidor onde o app roda. Confirme a região no painel da Supabase e no provedor do servidor. |
| Nos últimos 12 meses, você recebeu pedidos de autoridades públicas por dados de usuários? | **Não** (se for verdade). |
| Quais políticas você tem para pedidos de autoridades públicas? | Marque as que se aplicam. A resposta honesta mais comum para uma empresa pequena: "revisão da legalidade do pedido" e "divulgação mínima necessária". |

---

## Instruções para o analista (colar)

> Aut Space is a web app: https://sistems-aut-space.rumjhv.easypanel.host
>
> 1. Open https://sistems-aut-space.rumjhv.easypanel.host/entrar and log in with:
>    Email: analista@aut-space.app
>    Password: [senha em .env.analista-meta, colar só no formulário da Meta]
> 2. Go to "Contas" (Accounts) and click "Conectar Instagram". Log in with an Instagram professional account and grant the permissions.
> 3. Comments and messages (instagram_manage_comments, instagram_manage_messages): go to "Modelos" (Templates), choose "Mandar um link" (Send a link), pick one of your posts, set the keyword LINK and save. From another Instagram account, comment LINK on that post. Within about one minute the commenter receives a private reply in Direct.
> 4. Story replies (instagram_manage_messages): in "Modelos", choose "Resposta a story" (Story reply) and save. Reply to a Story of the connected account from another account. The automatic answer arrives in Direct.
> 5. Publishing (instagram_content_publish): go to "Agenda" > "Novo post", upload a photo or video, write a caption and choose "Publicar agora" (Publish now).
> 6. Insights (instagram_manage_insights): go to "Dados" (Data) and click "Atualizar dados" (Refresh data).
>
> The interface is in Brazilian Portuguese. The words in quotes above are the exact button and menu labels.

---

## Depois da aprovação

O pedido foi aprovado em 22 de dezembro de 2026, com as 6 permissões.

1. **Publicar o app:** painel do app > Publicar. Sem isso a Meta não manda os avisos de verdade.
2. **Avisos na hora (webhooks):** a Meta avisa cada comentário e cada direct, e a mensagem sai em segundos. A leitura continua como rede de segurança. Como ligar: README, seção 6.
3. **Contas de clientes:** com o app publicado, podem ser conectadas sem função no app. Antes, o @ precisa entrar em `ALLOWED_IG_USERNAMES`.

## Pedidos futuros

WhatsApp, anúncios e Páginas do Facebook continuam como casos de uso no app. Cada um vira um pedido de análise próprio, com textos e vídeos, quando a função existir no Aut Space.
