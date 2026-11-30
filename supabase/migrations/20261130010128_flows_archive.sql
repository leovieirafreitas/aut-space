-- Fluxos podem ser arquivados: saem da lista principal e param de rodar, mas o histórico fica.
alter table public.automations add column if not exists archived_at timestamptz;
create index if not exists automations_archived_idx on public.automations (archived_at);
