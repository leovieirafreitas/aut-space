-- Login unificado da Meta (Instagram API with Unified Login).
-- O token agora é de usuário do sistema da empresa (BISU): pode não vencer, e um login cobre
-- todas as contas do Instagram que a pessoa escolheu compartilhar.

-- Token que não vence: token_expires_at fica nulo.
alter table public.accounts alter column token_expires_at drop not null;

-- Portfólio empresarial (client_business_id) dono do token.
alter table public.accounts add column if not exists client_business_id text;

-- Quando o token foi conferido na Meta pela última vez (cron diário).
alter table public.accounts add column if not exists token_checked_at timestamptz;

comment on column public.accounts.access_token_enc is
  'Token de usuário do sistema da empresa (BISU), criptografado com AES-256-GCM pela chave TOKEN_ENCRYPTION_KEY do app.';
comment on column public.accounts.token_expires_at is 'Nulo quando o token não vence.';
