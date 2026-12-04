-- Dono de cada conta do Instagram. Cada login do painel só vê as contas (e tudo o que pende delas) do seu dono.
-- "admin" é o login principal; "reviewer" é o login do analista da Meta. As contas que já existem são do principal.
alter table public.accounts add column if not exists owner text not null default 'admin';
create index if not exists accounts_owner_idx on public.accounts (owner);
