-- Contas com gente esperando no portão "segue para receber". O motor usa isso para saber de quais
-- contas ler o direct sem baixar a lista inteira de pessoas a cada 30 s.
create or replace function public.open_gate_accounts()
returns setof uuid
language sql stable
set search_path = public
as $$
  select distinct g.account_id
  from follow_gates g
  join automations a on a.id = g.automation_id and a.active
  where g.status in ('waiting_reply', 'waiting_follow');
$$;
revoke all on function public.open_gate_accounts() from public, anon, authenticated;
grant execute on function public.open_gate_accounts() to service_role;
