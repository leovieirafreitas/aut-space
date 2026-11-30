-- Portão de seguidor: o link só sai para quem segue a conta.
-- Comentou e já segue → recebe o link. Não segue → recebe o pedido para seguir e responder no direct.
-- Depois que a pessoa responde (a Meta abre 24h de conversa), o motor confere a cada minuto
-- se ela já segue e manda o link assim que seguir.

alter table public.automations
  add column if not exists gate_text text check (gate_text is null or char_length(gate_text) between 1 and 1000),
  add column if not exists nudge_text text check (nudge_text is null or char_length(nudge_text) between 1 and 1000);

comment on column public.automations.gate_text is 'Portão: direct para quem comentou e ainda não segue.';
comment on column public.automations.nudge_text is 'Portão: lembrete quando a pessoa responde e ainda não segue.';

create table if not exists public.follow_gates (
  id                    uuid primary key default gen_random_uuid(),
  automation_id         uuid not null references public.automations(id) on delete cascade,
  account_id            uuid not null references public.accounts(id) on delete cascade,
  commenter_id          text not null,
  commenter_username    text,
  comment_id            text,

  status                text not null default 'waiting_reply'
                        check (status in ('waiting_reply', 'waiting_follow', 'delivered', 'expired')),

  -- Última mensagem da pessoa no direct (abre a janela de 24h da Meta).
  last_user_message_id  text,
  last_user_message_at  timestamptz,
  -- Última mensagem dela que já recebeu lembrete (um lembrete por resposta, nada de spam).
  nudged_message_id     text,

  checks                integer not null default 0,
  last_checked_at       timestamptz,
  delivered_at          timestamptz,
  delivered_message_id  text,
  last_error            text,

  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (automation_id, commenter_id)
);

create index if not exists follow_gates_open_idx
  on public.follow_gates (account_id)
  where status in ('waiting_reply', 'waiting_follow');

drop trigger if exists follow_gates_set_updated_at on public.follow_gates;
create trigger follow_gates_set_updated_at
  before update on public.follow_gates
  for each row execute function public.set_updated_at();

alter table public.follow_gates enable row level security;
revoke all on public.follow_gates from anon, authenticated;
grant select, insert, update, delete on public.follow_gates to service_role;

-- Novo estado do comentário: entrou no portão (pediu para seguir).
alter table public.automation_runs drop constraint if exists automation_runs_dm_status_check;
alter table public.automation_runs add constraint automation_runs_dm_status_check
  check (dm_status in ('pending', 'sent', 'failed', 'skipped_duplicate', 'skipped_old', 'gated'));
