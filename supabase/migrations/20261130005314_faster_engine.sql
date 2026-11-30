-- Motor mais rápido: roda a cada 10 segundos (antes, a cada minuto).
-- Com rodadas mais próximas, cada pessoa do portão ganha uma trava para nunca receber a mesma mensagem duas vezes.

alter table public.follow_gates add column if not exists locked_until timestamptz;

select cron.unschedule(jobid) from cron.job where jobname = 'aut-space-run-automations';

select cron.schedule(
  'aut-space-run-automations',
  '10 seconds',
  $job$
  select net.http_get(
    url := 'https://aut-space.vercel.app/api/cron/run-automations',
    headers := jsonb_build_object(
      'Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'aut_cron_secret')
    ),
    timeout_milliseconds := 55000
  );
  $job$
);
