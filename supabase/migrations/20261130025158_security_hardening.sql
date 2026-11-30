-- Reforço de segurança.
-- 1) Nenhuma tabela pública dá permissão a anon/authenticated (só o servidor, com a chave secreta, acessa).
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from anon, authenticated, public;
grant execute on all functions in schema public to service_role;
-- 2) Tabelas, sequências e funções criadas daqui para frente também nascem fechadas.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from anon, authenticated, public;
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated, public;

-- 3) Tentativas de login no painel, para bloquear força bruta. O IP fica só como hash.
create table if not exists public.login_attempts (
  id          bigint generated always as identity primary key,
  ip_hash     text not null,
  success     boolean not null default false,
  created_at  timestamptz not null default now()
);
create index if not exists login_attempts_recent on public.login_attempts (created_at desc);
create index if not exists login_attempts_ip on public.login_attempts (ip_hash, created_at desc);
alter table public.login_attempts enable row level security;
grant select, insert, delete on public.login_attempts to service_role;

-- 4) Índices nas chaves estrangeiras que faltavam.
create index if not exists contacts_last_automation_id_idx on public.contacts (last_automation_id);
create index if not exists scheduled_posts_automation_id_idx on public.scheduled_posts (automation_id);
