-- O motor passou a rodar no servidor próprio (Easypanel). O banco chama o motor lá, não mais na Vercel.
-- Mesma função e mesmo ritmo de antes (1 vez por minuto, 30 s com gente no portão); muda só o endereço.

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
    url := 'https://sistems-aut-space.rumjhv.easypanel.host/api/cron/run-automations',
    headers := jsonb_build_object(
      'Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'aut_cron_secret')
    ),
    timeout_milliseconds := 55000
  );
end;
$$;
revoke all on function public.engine_tick() from public, anon, authenticated;
