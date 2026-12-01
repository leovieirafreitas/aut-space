-- Pausa compartilhada quando a Meta limita os pedidos: todos os servidores respeitam o mesmo prazo.
alter table public.accounts add column if not exists meta_paused_until timestamptz;
alter table public.accounts add column if not exists meta_pause_level int not null default 0;
