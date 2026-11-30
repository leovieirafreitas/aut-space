-- Chaves de acesso do servidor MCP do Aut Space (Claude e outros clientes).
-- Só o hash SHA-256 da chave fica salvo; a chave aparece uma vez, na hora de criar.
create table if not exists public.api_tokens (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (char_length(name) between 1 and 60),
  token_hash    text not null unique,
  token_hint    text not null,
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz,
  revoked_at    timestamptz
);
alter table public.api_tokens enable row level security;
revoke all on public.api_tokens from anon, authenticated;
grant select, insert, update, delete on public.api_tokens to service_role;
