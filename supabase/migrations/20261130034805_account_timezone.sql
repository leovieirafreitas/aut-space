-- Fuso horário de quem usa a conta (detectado pelo navegador). Horários das telas e do agendamento seguem ele.
alter table public.accounts add column if not exists timezone text not null default 'America/Sao_Paulo';
