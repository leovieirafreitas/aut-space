-- Resposta a story: o fluxo pode não ter palavra-chave (vale para qualquer resposta ao story).
alter table public.automations drop constraint if exists automations_keywords_check;
alter table public.automations add constraint automations_keywords_check
  check (
    cardinality(keywords) <= 20
    and (cardinality(keywords) >= 1 or template = 'story_reply')
  );
