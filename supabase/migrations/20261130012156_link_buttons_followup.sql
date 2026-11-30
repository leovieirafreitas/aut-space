-- Botões de link (até 3, cada um com nome) e a mensagem seguinte depois do link.

alter table public.automations
  -- [{ "label": "Abrir o e-book", "url": "https://..." }, ...] (até 3; a Meta aceita 3 botões por mensagem)
  add column if not exists buttons jsonb not null default '[]'::jsonb
    check (jsonb_typeof(buttons) = 'array' and jsonb_array_length(buttons) <= 3),
  -- Mensagem seguinte (opcional): texto, botões e a resposta rápida que a chama quando o link foi pelo 1º direct.
  add column if not exists followup_text text check (followup_text is null or char_length(followup_text) between 1 and 640),
  add column if not exists followup_buttons jsonb not null default '[]'::jsonb
    check (jsonb_typeof(followup_buttons) = 'array' and jsonb_array_length(followup_buttons) <= 3),
  add column if not exists followup_label text check (followup_label is null or char_length(followup_label) between 1 and 20);

-- Link antigo vira o primeiro botão.
update public.automations
set buttons = jsonb_build_array(jsonb_build_object('label', 'Abrir o link', 'url', link_url))
where link_url is not null and buttons = '[]'::jsonb;

-- Quem recebeu o link e ainda vai receber a mensagem seguinte (espera a pessoa tocar/responder).
create table if not exists public.followups (
  id                    uuid primary key default gen_random_uuid(),
  automation_id         uuid not null references public.automations(id) on delete cascade,
  account_id            uuid not null references public.accounts(id) on delete cascade,
  commenter_id          text not null,
  commenter_username    text,
  status                text not null default 'waiting_reply' check (status in ('waiting_reply', 'sent', 'expired')),
  sent_at               timestamptz,
  last_error            text,
  locked_until          timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (automation_id, commenter_id)
);

create index if not exists followups_open_idx on public.followups (account_id) where status = 'waiting_reply';

drop trigger if exists followups_set_updated_at on public.followups;
create trigger followups_set_updated_at before update on public.followups
  for each row execute function public.set_updated_at();

alter table public.followups enable row level security;
revoke all on public.followups from anon, authenticated;
grant select, insert, update, delete on public.followups to service_role;
