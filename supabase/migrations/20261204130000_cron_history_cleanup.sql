-- O pg_cron guarda uma linha por execução (o motor roda a cada 10 s: ~8,6 mil por dia).
-- Todo dia às 04:17 UTC apaga o histórico com mais de 2 dias.
select cron.schedule(
  'aut-space-limpa-historico-cron',
  '17 4 * * *',
  $$delete from cron.job_run_details where end_time < now() - interval '2 days'$$
);
