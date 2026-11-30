-- Fase 2 · Agenda: posts agendados e o armazenamento das mídias.
-- A Meta publica a partir de uma URL pública, então as mídias ficam num bucket público com nomes aleatórios.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('posts', 'posts', true, 52428800, array['image/jpeg', 'video/mp4', 'video/quicktime'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create table if not exists public.scheduled_posts (
  id                  uuid primary key default gen_random_uuid(),
  account_id          uuid not null references public.accounts(id) on delete cascade,

  kind                text not null check (kind in ('IMAGE', 'CAROUSEL', 'REELS', 'STORIES')),
  caption             text check (caption is null or char_length(caption) <= 2200),
  -- [{ "path": "...", "url": "https://...", "type": "image" | "video", "mime": "image/jpeg" }]
  media               jsonb not null check (jsonb_typeof(media) = 'array' and jsonb_array_length(media) between 1 and 10),
  share_to_feed       boolean not null default true,

  scheduled_at        timestamptz not null,
  status              text not null default 'scheduled'
                      check (status in ('scheduled', 'publishing', 'published', 'failed', 'canceled')),

  -- Andamento na Meta
  children_ids        text[],
  container_id        text,
  published_media_id  text,
  permalink           text,
  published_at        timestamptz,
  attempts            integer not null default 0,
  last_error          text,
  locked_until        timestamptz,

  -- Gatilho para ligar no post assim que ele for publicado (opcional).
  -- { "template": "link", "keywords": [...], "dm_text": "...", "link_url": "...", "public_reply_text": "...", "gate_text": "...", "nudge_text": "..." }
  trigger             jsonb,
  automation_id       uuid references public.automations(id) on delete set null,

  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists scheduled_posts_due_idx
  on public.scheduled_posts (scheduled_at)
  where status in ('scheduled', 'publishing');
create index if not exists scheduled_posts_account_idx on public.scheduled_posts (account_id, scheduled_at desc);

drop trigger if exists scheduled_posts_set_updated_at on public.scheduled_posts;
create trigger scheduled_posts_set_updated_at
  before update on public.scheduled_posts
  for each row execute function public.set_updated_at();

alter table public.scheduled_posts enable row level security;
revoke all on public.scheduled_posts from anon, authenticated;
grant select, insert, update, delete on public.scheduled_posts to service_role;
