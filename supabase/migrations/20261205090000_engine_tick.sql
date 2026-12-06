-- O motor roda na Vercel e cada chamada gasta CPU de lá (o plano grátis tem 4 h por mês).
-- Antes: o pg_cron chamava a Vercel a cada 10 s, com ou sem trabalho (8.640 chamadas por dia).
-- Agora: o pg_cron continua batendo a cada 10 s, mas só aqui no banco (não gasta nada na Vercel).
-- A função engine_tick decide se chama o motor:
--   - normal: 1 vez por minuto (os comentários já são lidos 1 vez por minuto, então nenhum direct deixa de sair);
--   - a cada 30 s só quando alguém está esperando no portão (recebeu o direct há até 3 min ou tocou em
--     "Já segui" há até 5 min), tem mensagem seguinte recém-criada ou post na hora de sair.

-- Estado do motor: quando chamou a Vercel e quando fez cada leitura periódica (o motor reserva aqui).
create table if not exists public.engine_state (
  id int primary key default 1 check (id = 1),
  last_call_at timestamptz,
  last_direct_at timestamptz,
  last_housekeeping_at timestamptz
);
alter table public.engine_state enable row level security;
insert into public.engine_state (id) values (1) on conflict (id) do nothing;

create or replace function public.engine_tick()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  busy boolean;
  gap interval;
  claimed int;
begin
  busy :=
    -- gente no portão: recebeu o direct há pouco ou acabou de tocar em "Já segui"
    exists (
      select 1 from follow_gates
      where status in ('waiting_reply', 'waiting_follow')
        and (created_at > now() - interval '3 minutes' or last_user_message_at > now() - interval '5 minutes')
    )
    -- mensagem seguinte recém-criada, esperando a pessoa responder
    or exists (select 1 from followups where status = 'waiting_reply' and created_at > now() - interval '3 minutes')
    -- post na hora de sair (ou sendo publicado)
    or exists (
      select 1 from scheduled_posts
      where status = 'publishing' or (status = 'scheduled' and scheduled_at <= now() + interval '1 minute')
    );

  -- 25 s / 55 s: o pg_cron bate a cada 10 s, então na prática vira 30 s / 1 min.
  gap := case when busy then interval '25 seconds' else interval '55 seconds' end;

  update engine_state
     set last_call_at = now()
   where id = 1 and (last_call_at is null or last_call_at < now() - gap);
  get diagnostics claimed = row_count;
  if claimed = 0 then
    return;
  end if;

  perform net.http_get(
    url := 'https://aut-space.vercel.app/api/cron/run-automations',
    headers := jsonb_build_object(
      'Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'aut_cron_secret')
    ),
    timeout_milliseconds := 55000
  );
end;
$$;
revoke all on function public.engine_tick() from public, anon, authenticated;

-- O job existente passa a chamar a função (mesmo nome, mesmo intervalo de 10 s, agora só dentro do banco).
select cron.alter_job(
  job_id := (select jobid from cron.job where jobname = 'aut-space-run-automations'),
  command := 'select public.engine_tick();'
);

-- O motor (chave de servidor) reserva as leituras nesta tabela; sem isso o PostgREST responde 403.
grant select, update on table public.engine_state to service_role;
