-- Nome da alteração: cadastros do Frete (transportadoras, motoristas e veículos)
-- Objetivo: compartilhar entre os usuários os cadastros da tela Fretes. Sem esta
-- tabela o app funciona, mas guarda os cadastros só no navegador de cada pessoa.
-- Como usar: executar manualmente no SQL Editor do Supabase. Pode rodar de novo.
-- Risco: baixo; cria uma tabela nova e não altera as existentes.

begin;

create table if not exists public.freight_registry (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null check (kind in ('carrier', 'driver', 'vehicle')),
  name text not null check (length(trim(name)) >= 2),
  active boolean not null default true,
  -- documento, telefone, vínculo, placas e RNTRC, conforme o tipo
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists freight_registry_org_kind_idx
  on public.freight_registry (organization_id, kind, name);

alter table public.freight_registry enable row level security;

revoke all on public.freight_registry from anon;
grant select, insert, update, delete on public.freight_registry to authenticated;

-- Contém CPF e telefone de motorista: só quem opera o frete lê e altera.
drop policy if exists freight_registry_operators on public.freight_registry;
create policy freight_registry_operators
on public.freight_registry
for all to authenticated
using (exists (
  select 1 from public.organization_members om
   where om.organization_id = freight_registry.organization_id
     and om.user_id = (select auth.uid())
     and lower(coalesce(om.role, '')) in ('admin', 'frete', 'frota')
))
with check (exists (
  select 1 from public.organization_members om
   where om.organization_id = freight_registry.organization_id
     and om.user_id = (select auth.uid())
     and lower(coalesce(om.role, '')) in ('admin', 'frete', 'frota')
));

commit;

-- A API precisa reconhecer a tabela nova.
notify pgrst, 'reload schema';
