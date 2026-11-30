-- Fase 1 · Modelos de gatilho e link.
-- template: qual modelo criou o gatilho (link, nudge, follow_gate…). link_url entra no direct pelo {{link}}.

alter table public.automations
  add column if not exists template text not null default 'link',
  add column if not exists link_url text check (link_url is null or link_url ~* '^https?://');

comment on column public.automations.template is
  'Modelo do gatilho: link, nudge, follow_gate, gift_followers, email_capture, dm_keyword.';
comment on column public.automations.link_url is 'Link entregue no direct, no lugar de {{link}}.';
