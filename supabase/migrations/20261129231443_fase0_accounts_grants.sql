-- Fase 0 · Acesso do servidor à tabela de contas.
-- Em projetos novos do Supabase as tabelas não ficam expostas na API por padrão.
-- Liberamos só para o service_role (a chave secreta do servidor). anon e authenticated continuam sem acesso.

grant select, insert, update, delete on table public.accounts to service_role;
