-- Fase 1 · Agendador: chama o motor dos gatilhos a cada minuto.
-- Pré-requisito (fora das migrations, para a chave não ir para o Git):
--   select vault.create_secret('<CRON_SECRET>', 'aut_cron_secret');

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule(jobid) from cron.job where jobname = 'aut-space-run-automations';

select cron.schedule(
  'aut-space-run-automations',
  '* * * * *',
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
