-- Fase 0 · Contas do Instagram conectadas pelo login oficial (API com login do Instagram).
-- Só o servidor do Aut Space lê e escreve aqui, usando a chave secreta do Supabase.

create table if not exists public.accounts (
  id                  uuid primary key default gen_random_uuid(),

  -- ID da conta profissional (campo user_id do /me). É o mesmo ID que chega nos webhooks
  -- e o que vai nas chamadas /{ig-id}/media e /{ig-id}/messages.
  ig_user_id          text not null unique,
  -- ID com escopo do app (campo id do /me).
  app_scoped_id       text,

  username            text not null,
  name                text,
  account_type        text,
  profile_picture_url text,
  followers_count     integer,
  follows_count       integer,
  media_count         integer,

  -- Permissões que a pessoa aprovou no login.
  permissions         text[] not null default '{}',

  -- Token de 60 dias, criptografado no app com AES-256-GCM. Nunca em texto puro.
  access_token_enc    text not null,
  token_expires_at    timestamptz not null,
  token_refreshed_at  timestamptz not null default now(),

  status              text not null default 'active'
                      check (status in ('active', 'expired', 'error')),
  last_error          text,

  connected_at        timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

comment on table public.accounts is 'Contas do Instagram conectadas ao Aut Space.';
comment on column public.accounts.access_token_enc is 'Token longo (60 dias) criptografado com AES-256-GCM pela chave TOKEN_ENCRYPTION_KEY do app.';

-- O cron de renovação procura tokens ativos perto de vencer.
create index if not exists accounts_token_expires_at_idx
  on public.accounts (token_expires_at)
  where status <> 'expired';

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists accounts_set_updated_at on public.accounts;
create trigger accounts_set_updated_at
  before update on public.accounts
  for each row execute function public.set_updated_at();

-- RLS ligado e nenhuma policy: a chave pública (anon) não enxerga nada.
-- O servidor usa a chave secreta, que passa por cima do RLS.
alter table public.accounts enable row level security;
revoke all on public.accounts from anon, authenticated;
