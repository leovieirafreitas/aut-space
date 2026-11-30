-- Fase 1 · Gatilhos: comentário com palavra-chave → direct (resposta privada) + resposta pública.
-- Só o servidor do Aut Space lê e escreve aqui (service_role). anon e authenticated não têm acesso.

-- Gatilho: um post, as palavras e as mensagens.
create table if not exists public.automations (
  id                  uuid primary key default gen_random_uuid(),
  account_id          uuid not null references public.accounts(id) on delete cascade,
  name                text not null,

  -- Post vigiado (cópia dos dados para mostrar no painel sem chamar a Meta).
  media_id            text not null,
  media_permalink     text,
  media_caption       text,
  media_thumbnail_url text,
  media_type          text,

  keywords            text[] not null check (cardinality(keywords) between 1 and 20),
  dm_text             text not null check (char_length(dm_text) between 1 and 1000),
  public_reply_text   text check (public_reply_text is null or char_length(public_reply_text) between 1 and 300),

  active              boolean not null default true,
  -- Só comentários feitos a partir daqui disparam o gatilho (nada de mandar direct para comentários antigos).
  starts_at           timestamptz not null default now(),
  last_polled_at      timestamptz,
  last_error          text,
  -- Trava para duas execuções não processarem o mesmo gatilho ao mesmo tempo.
  locked_until        timestamptz,

  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists automations_account_idx on public.automations (account_id);
create index if not exists automations_active_idx on public.automations (active) where active;

-- Execução: um comentário que bateu com o gatilho e o que aconteceu com ele.
create table if not exists public.automation_runs (
  id                  uuid primary key default gen_random_uuid(),
  automation_id       uuid not null references public.automations(id) on delete cascade,
  account_id          uuid not null references public.accounts(id) on delete cascade,

  -- Um comentário só é processado uma vez, nunca duas.
  comment_id          text not null unique,
  media_id            text not null,
  commenter_id        text,
  commenter_username  text,
  comment_text        text,
  commented_at        timestamptz,
  keyword             text,

  dm_status           text not null default 'pending'
                      check (dm_status in ('pending', 'sent', 'failed', 'skipped_duplicate', 'skipped_old')),
  dm_message_id       text,
  dm_error            text,

  reply_status        text not null default 'pending'
                      check (reply_status in ('pending', 'sent', 'failed', 'skipped')),
  reply_id            text,
  reply_error         text,

  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists automation_runs_automation_idx on public.automation_runs (automation_id, created_at desc);
create index if not exists automation_runs_account_idx on public.automation_runs (account_id, created_at desc);

-- Regra de ouro: no máximo um direct por pessoa em cada gatilho.
create unique index if not exists automation_runs_one_dm_per_person
  on public.automation_runs (automation_id, commenter_id)
  where dm_status = 'sent';

-- Contato: quem interagiu com a conta por um gatilho.
create table if not exists public.contacts (
  id                  uuid primary key default gen_random_uuid(),
  account_id          uuid not null references public.accounts(id) on delete cascade,
  ig_scoped_id        text not null,
  username            text,
  first_seen_at       timestamptz not null default now(),
  last_seen_at        timestamptz not null default now(),
  interactions        integer not null default 1,
  dm_sent_count       integer not null default 0,
  last_automation_id  uuid references public.automations(id) on delete set null,
  last_comment_text   text,
  unique (account_id, ig_scoped_id)
);

create index if not exists contacts_account_idx on public.contacts (account_id, last_seen_at desc);

-- Registra uma interação (cria o contato ou soma no existente).
create or replace function public.record_contact(
  p_account_id uuid,
  p_ig_scoped_id text,
  p_username text,
  p_automation_id uuid,
  p_comment_text text,
  p_dm_sent boolean
) returns void
language sql
set search_path = ''
as $$
  insert into public.contacts (account_id, ig_scoped_id, username, last_automation_id, last_comment_text, dm_sent_count)
  values (p_account_id, p_ig_scoped_id, p_username, p_automation_id, p_comment_text, case when p_dm_sent then 1 else 0 end)
  on conflict (account_id, ig_scoped_id) do update set
    username           = coalesce(excluded.username, public.contacts.username),
    last_seen_at       = now(),
    interactions       = public.contacts.interactions + 1,
    dm_sent_count      = public.contacts.dm_sent_count + case when p_dm_sent then 1 else 0 end,
    last_automation_id = excluded.last_automation_id,
    last_comment_text  = excluded.last_comment_text;
$$;

drop trigger if exists automations_set_updated_at on public.automations;
create trigger automations_set_updated_at
  before update on public.automations
  for each row execute function public.set_updated_at();

drop trigger if exists automation_runs_set_updated_at on public.automation_runs;
create trigger automation_runs_set_updated_at
  before update on public.automation_runs
  for each row execute function public.set_updated_at();

alter table public.automations enable row level security;
alter table public.automation_runs enable row level security;
alter table public.contacts enable row level security;

revoke all on public.automations, public.automation_runs, public.contacts from anon, authenticated;
grant select, insert, update, delete on public.automations, public.automation_runs, public.contacts to service_role;

revoke all on function public.record_contact(uuid, text, text, uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.record_contact(uuid, text, text, uuid, text, boolean) to service_role;
