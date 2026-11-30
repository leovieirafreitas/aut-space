-- Fase 3: os números da tela Dados ficam guardados aqui. A tela lê na hora; a API da Meta só é chamada
-- no botão "Atualizar dados" e na atualização automática diária.
create table if not exists public.insights_snapshots (
  account_id  uuid not null references public.accounts(id) on delete cascade,
  period      int  not null check (period in (7, 30)),
  data        jsonb not null,
  fetched_at  timestamptz not null default now(),
  primary key (account_id, period)
);
alter table public.insights_snapshots enable row level security;
grant select, insert, update, delete on public.insights_snapshots to service_role;
