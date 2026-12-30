-- Agenda Natália Rodrigues — schema inicial para Supabase/Postgres
-- Multiunidade, sem dados reais e sem segredos.
-- Execute em um projeto Supabase novo. Depois execute 002_rls.sql.
-- IDs de origem (source_system/source_id) preservam a rastreabilidade da
-- migração do Corthy e permitem reexecutar importações sem duplicar registros.

begin;

-- gen_random_uuid() é nativo do Postgres atual/Supabase; nenhuma extensão
-- adicional é necessária para esta base.

-- ---------------------------------------------------------------------------
-- Funções utilitárias
-- ---------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create or replace function public.touch_row()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  if auth.uid() is not null then
    new.updated_by := auth.uid();
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Unidades, usuários, perfis e permissões
-- ---------------------------------------------------------------------------

create table public.units (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  legal_name text,
  timezone text not null default 'America/Sao_Paulo',
  phone text,
  whatsapp text,
  email text,
  address jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  source_system text,
  source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid
);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  email text,
  phone text,
  avatar_url text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.unit_memberships (
  unit_id uuid not null references public.units(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('admin', 'reception', 'professional')),
  professional_id uuid,
  can_view_financials boolean not null default false,
  can_manage_financials boolean not null default false,
  can_manage_stock boolean not null default false,
  can_manage_catalog boolean not null default false,
  can_manage_marketing boolean not null default false,
  can_manage_users boolean not null default false,
  permissions jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  source_system text,
  source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  primary key (unit_id, user_id),
  check (role <> 'professional' or professional_id is not null),
  check (not can_manage_financials or can_view_financials)
);

create index unit_memberships_user_idx
  on public.unit_memberships (user_id, active);

-- Helpers usados pelas políticas RLS e pelas funções de domínio.
-- SECURITY DEFINER evita recursão ao consultar memberships dentro das policies.
create or replace function public.unit_role(p_unit_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select m.role
  from public.unit_memberships m
  join public.profiles p on p.id = m.user_id
  where m.unit_id = p_unit_id
    and m.user_id = auth.uid()
    and m.active
    and p.active
  limit 1;
$$;

create or replace function public.is_unit_member(p_unit_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.unit_role(p_unit_id) is not null;
$$;

create or replace function public.is_unit_admin(p_unit_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.unit_role(p_unit_id) = 'admin';
$$;

create or replace function public.can_operate_unit(p_unit_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.unit_role(p_unit_id) in ('admin', 'reception');
$$;

create or replace function public.has_unit_permission(
  p_unit_id uuid,
  p_permission text
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.unit_memberships m
    join public.profiles p on p.id = m.user_id
    where m.unit_id = p_unit_id
      and m.user_id = auth.uid()
      and m.active
      and p.active
      and (
        m.role = 'admin'
        or case p_permission
          when 'view_financials' then m.can_view_financials
          when 'manage_financials' then m.can_manage_financials
          when 'manage_stock' then m.can_manage_stock
          when 'manage_catalog' then m.can_manage_catalog
          when 'manage_marketing' then m.can_manage_marketing
          when 'manage_users' then m.can_manage_users
          else coalesce((m.permissions ->> p_permission)::boolean, false)
        end
      )
  );
$$;

create or replace function public.current_professional_id(p_unit_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select m.professional_id
  from public.unit_memberships m
  join public.profiles p on p.id = m.user_id
  where m.unit_id = p_unit_id
    and m.user_id = auth.uid()
    and m.active
    and p.active
  limit 1;
$$;

create or replace function public.is_own_professional(
  p_unit_id uuid,
  p_professional_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_professional_id is not null
     and p_professional_id = public.current_professional_id(p_unit_id);
$$;

-- ---------------------------------------------------------------------------
-- Profissionais
-- commission_policy:
--   none   = assalariada/sem percentual (regra de Tayna e Anaile)
--   gel_50 = 50% somente em serviços marcados gel_eligible (regra da Júlia)
--   custom = percentual configurável por profissional/item
-- ---------------------------------------------------------------------------

create table public.professionals (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  profile_id uuid references public.profiles(id) on delete set null,
  name text not null,
  role_title text,
  email text,
  phone text,
  specialties text[] not null default '{}',
  color text,
  commission_policy text not null default 'custom'
    check (commission_policy in ('none', 'gel_50', 'custom')),
  default_commission_rate numeric(7,4) not null default 0
    check (default_commission_rate between 0 and 100),
  active boolean not null default true,
  online_bookable boolean not null default true,
  notes text,
  source_system text,
  source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  deleted_at timestamptz,
  unique (id, unit_id),
  check (
    (commission_policy = 'none' and default_commission_rate = 0)
    or commission_policy <> 'none'
  )
);

alter table public.unit_memberships
  add constraint unit_memberships_professional_fk
  foreign key (professional_id, unit_id)
  references public.professionals(id, unit_id)
  on delete restrict;

create table public.professional_schedules (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  professional_id uuid not null,
  weekday smallint not null check (weekday between 0 and 6),
  starts_at time not null,
  ends_at time not null,
  break_starts_at time,
  break_ends_at time,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (professional_id, unit_id)
    references public.professionals(id, unit_id) on delete cascade,
  check (ends_at > starts_at),
  check (
    (break_starts_at is null and break_ends_at is null)
    or (break_starts_at is not null and break_ends_at > break_starts_at)
  )
);

create table public.professional_time_off (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  professional_id uuid not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  foreign key (professional_id, unit_id)
    references public.professionals(id, unit_id) on delete cascade,
  check (ends_at > starts_at)
);

-- ---------------------------------------------------------------------------
-- Clientes
-- ---------------------------------------------------------------------------

create table public.clients (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  name text not null,
  phone text,
  phone_digits text generated always as (
    nullif(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), '')
  ) stored,
  whatsapp text,
  email text,
  birthday date,
  document text,
  address jsonb not null default '{}'::jsonb,
  notes text,
  anamnesis text,
  allergies text,
  preferences text,
  marketing_consent boolean not null default false,
  active boolean not null default true,
  source_system text,
  source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  deleted_at timestamptz,
  unique (id, unit_id)
);

create table public.client_tags (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  name text not null,
  color text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, unit_id),
  unique (unit_id, name)
);

create table public.client_tag_assignments (
  unit_id uuid not null references public.units(id) on delete cascade,
  client_id uuid not null,
  tag_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (client_id, tag_id),
  foreign key (client_id, unit_id)
    references public.clients(id, unit_id) on delete cascade,
  foreign key (tag_id, unit_id)
    references public.client_tags(id, unit_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Serviços
-- ---------------------------------------------------------------------------

create table public.service_categories (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  name text not null,
  sort_order integer not null default 0,
  active boolean not null default true,
  source_system text,
  source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, unit_id),
  unique (unit_id, name)
);

create table public.services (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  category_id uuid,
  name text not null,
  description text,
  duration_minutes integer not null default 60 check (duration_minutes > 0),
  price numeric(14,2) not null default 0 check (price >= 0),
  default_commission_rate numeric(7,4) not null default 0
    check (default_commission_rate between 0 and 100),
  gel_eligible boolean not null default false,
  online_bookable boolean not null default true,
  active boolean not null default true,
  sort_order integer not null default 0,
  source_system text,
  source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  deleted_at timestamptz,
  unique (id, unit_id),
  foreign key (category_id, unit_id)
    references public.service_categories(id, unit_id) on delete set null (category_id)
);

create table public.professional_services (
  unit_id uuid not null references public.units(id) on delete cascade,
  professional_id uuid not null,
  service_id uuid not null,
  custom_duration_minutes integer check (custom_duration_minutes > 0),
  custom_price numeric(14,2) check (custom_price >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (professional_id, service_id),
  foreign key (professional_id, unit_id)
    references public.professionals(id, unit_id) on delete cascade,
  foreign key (service_id, unit_id)
    references public.services(id, unit_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Fornecedores, produtos e estoque
-- stock_quantity é a posição registrada. Toda alteração operacional deve
-- nascer de stock_movements; o trigger abaixo atualiza o saldo do produto.
-- ---------------------------------------------------------------------------

create table public.suppliers (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  name text not null,
  contact_name text,
  phone text,
  email text,
  document text,
  address jsonb not null default '{}'::jsonb,
  notes text,
  active boolean not null default true,
  source_system text,
  source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  deleted_at timestamptz,
  unique (id, unit_id)
);

create table public.product_categories (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  name text not null,
  sort_order integer not null default 0,
  active boolean not null default true,
  source_system text,
  source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, unit_id),
  unique (unit_id, name)
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  category_id uuid,
  supplier_id uuid,
  name text not null,
  description text,
  sku text,
  barcode text,
  cost_price numeric(14,2) not null default 0 check (cost_price >= 0),
  sale_price numeric(14,2) not null default 0 check (sale_price >= 0),
  stock_quantity numeric(14,3) not null default 0,
  minimum_stock numeric(14,3) not null default 0 check (minimum_stock >= 0),
  track_stock boolean not null default true,
  show_in_catalog boolean not null default false,
  active boolean not null default true,
  source_system text,
  source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  deleted_at timestamptz,
  unique (id, unit_id),
  foreign key (category_id, unit_id)
    references public.product_categories(id, unit_id) on delete set null (category_id),
  foreign key (supplier_id, unit_id)
    references public.suppliers(id, unit_id) on delete set null (supplier_id)
);

create table public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  product_id uuid not null,
  movement_type text not null check (
    movement_type in (
      'opening', 'purchase', 'sale', 'sale_reversal', 'return',
      'adjustment_in', 'adjustment_out', 'loss', 'transfer_in', 'transfer_out'
    )
  ),
  quantity_delta numeric(14,3) not null check (quantity_delta <> 0),
  unit_cost numeric(14,2) check (unit_cost is null or unit_cost >= 0),
  reason text,
  sale_item_id uuid,
  idempotency_key text unique,
  occurred_at timestamptz not null default now(),
  source_system text,
  source_id text,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  foreign key (product_id, unit_id)
    references public.products(id, unit_id) on delete restrict
);

create or replace function public.apply_stock_movement()
returns trigger
language plpgsql
as $$
begin
  update public.products
     set stock_quantity = stock_quantity + new.quantity_delta,
         updated_at = now()
   where id = new.product_id
     and unit_id = new.unit_id
     and track_stock;
  return new;
end;
$$;

create trigger stock_movements_apply
after insert on public.stock_movements
for each row execute function public.apply_stock_movement();

-- Movimentações são livro-razão: corrigir com movimento inverso, não editar.
create or replace function public.prevent_stock_movement_change()
returns trigger
language plpgsql
as $$
begin
  raise exception 'stock_movements é imutável; lance um movimento de estorno';
end;
$$;

create trigger stock_movements_immutable
before update or delete on public.stock_movements
for each row execute function public.prevent_stock_movement_change();

-- ---------------------------------------------------------------------------
-- Pacotes e créditos
-- Um modelo pode conter créditos de vários serviços. O saldo fica em
-- client_package_balances; cada uso ligado a item de venda é único.
-- ---------------------------------------------------------------------------

create table public.package_templates (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  name text not null,
  description text,
  price numeric(14,2) not null default 0 check (price >= 0),
  validity_days integer check (validity_days is null or validity_days > 0),
  active boolean not null default true,
  source_system text,
  source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  deleted_at timestamptz,
  unique (id, unit_id)
);

create table public.package_template_items (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  package_template_id uuid not null,
  service_id uuid not null,
  credits numeric(14,3) not null check (credits > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (package_template_id, service_id),
  foreign key (package_template_id, unit_id)
    references public.package_templates(id, unit_id) on delete cascade,
  foreign key (service_id, unit_id)
    references public.services(id, unit_id) on delete restrict
);

create table public.client_packages (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  client_id uuid not null,
  package_template_id uuid,
  name text not null,
  purchased_at timestamptz not null default now(),
  valid_from date,
  valid_until date,
  price_paid numeric(14,2) not null default 0 check (price_paid >= 0),
  status text not null default 'active'
    check (status in ('active', 'expired', 'cancelled', 'exhausted')),
  origin_sale_item_id uuid unique,
  notes text,
  source_system text,
  source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  deleted_at timestamptz,
  unique (id, unit_id),
  foreign key (client_id, unit_id)
    references public.clients(id, unit_id) on delete restrict,
  foreign key (package_template_id, unit_id)
    references public.package_templates(id, unit_id) on delete set null (package_template_id),
  check (valid_until is null or valid_from is null or valid_until >= valid_from)
);

create table public.client_package_balances (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  client_package_id uuid not null,
  service_id uuid not null,
  total_credits numeric(14,3) not null check (total_credits >= 0),
  used_credits numeric(14,3) not null default 0 check (used_credits >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_package_id, service_id),
  unique (id, unit_id),
  foreign key (client_package_id, unit_id)
    references public.client_packages(id, unit_id) on delete cascade,
  foreign key (service_id, unit_id)
    references public.services(id, unit_id) on delete restrict,
  check (used_credits <= total_credits)
);

create table public.package_credit_uses (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  client_package_id uuid not null,
  balance_id uuid not null,
  service_id uuid not null,
  sale_item_id uuid unique,
  appointment_id uuid,
  credits numeric(14,3) not null check (credits > 0),
  used_at timestamptz not null default now(),
  reversed_at timestamptz,
  reversal_reason text,
  idempotency_key text unique,
  source_system text,
  source_id text,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  foreign key (client_package_id, unit_id)
    references public.client_packages(id, unit_id) on delete restrict,
  foreign key (balance_id, unit_id)
    references public.client_package_balances(id, unit_id) on delete restrict,
  foreign key (service_id, unit_id)
    references public.services(id, unit_id) on delete restrict
);

-- ---------------------------------------------------------------------------
-- Agenda e agendamento online
-- Conflito não é bloqueado no banco porque encaixe consciente é permitido;
-- a aplicação avisa e grava overlap_allowed quando a equipe confirma.
-- ---------------------------------------------------------------------------

create table public.appointments (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  client_id uuid,
  guest_name text,
  guest_phone text,
  service_id uuid,
  professional_id uuid not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'scheduled' check (
    status in (
      'requested', 'scheduled', 'confirmed', 'arrived', 'in_progress',
      'completed', 'cancelled', 'no_show'
    )
  ),
  source text not null default 'manual'
    check (source in ('manual', 'online', 'import', 'phone', 'whatsapp')),
  overlap_allowed boolean not null default false,
  notes text,
  internal_notes text,
  confirmed_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  cancellation_reason text,
  sale_id uuid,
  source_system text,
  source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  deleted_at timestamptz,
  unique (id, unit_id),
  foreign key (client_id, unit_id)
    references public.clients(id, unit_id) on delete set null (client_id),
  foreign key (service_id, unit_id)
    references public.services(id, unit_id) on delete set null (service_id),
  foreign key (professional_id, unit_id)
    references public.professionals(id, unit_id) on delete restrict,
  check (ends_at > starts_at),
  check (client_id is not null or nullif(trim(coalesce(guest_name, '')), '') is not null)
);

create table public.appointment_items (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  appointment_id uuid not null,
  service_id uuid not null,
  professional_id uuid not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  price_snapshot numeric(14,2) check (price_snapshot is null or price_snapshot >= 0),
  status text not null default 'scheduled' check (
    status in ('scheduled', 'confirmed', 'completed', 'cancelled', 'no_show')
  ),
  notes text,
  source_system text,
  source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (appointment_id, unit_id)
    references public.appointments(id, unit_id) on delete cascade,
  foreign key (service_id, unit_id)
    references public.services(id, unit_id) on delete restrict,
  foreign key (professional_id, unit_id)
    references public.professionals(id, unit_id) on delete restrict,
  check (ends_at > starts_at)
);

alter table public.package_credit_uses
  add constraint package_credit_uses_appointment_fk
  foreign key (appointment_id, unit_id)
  references public.appointments(id, unit_id)
  on delete set null (appointment_id);

create table public.online_booking_requests (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  client_name text not null,
  client_phone text not null,
  client_email text,
  service_id uuid,
  professional_id uuid,
  desired_starts_at timestamptz not null,
  notes text,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'cancelled', 'expired')),
  appointment_id uuid,
  reviewed_at timestamptz,
  reviewed_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (service_id, unit_id)
    references public.services(id, unit_id) on delete set null (service_id),
  foreign key (professional_id, unit_id)
    references public.professionals(id, unit_id) on delete set null (professional_id),
  foreign key (appointment_id, unit_id)
    references public.appointments(id, unit_id) on delete set null (appointment_id)
);

-- ---------------------------------------------------------------------------
-- Formas de pagamento, contas e categorias financeiras
-- ---------------------------------------------------------------------------

create table public.payment_methods (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  name text not null,
  method_type text not null default 'other' check (
    method_type in (
      'pix', 'cash', 'credit_card', 'debit_card', 'transfer',
      'boleto', 'voucher', 'other'
    )
  ),
  fee_percent numeric(7,4) not null default 0 check (fee_percent between 0 and 100),
  fee_fixed numeric(14,2) not null default 0 check (fee_fixed >= 0),
  settlement_days integer not null default 0 check (settlement_days >= 0),
  active boolean not null default true,
  sort_order integer not null default 0,
  source_system text,
  source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, unit_id),
  unique (unit_id, name)
);

create table public.financial_accounts (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  name text not null,
  account_type text not null default 'bank'
    check (account_type in ('cash', 'bank', 'card', 'wallet', 'other')),
  opening_balance numeric(14,2) not null default 0,
  active boolean not null default true,
  source_system text,
  source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, unit_id),
  unique (unit_id, name)
);

create table public.financial_categories (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  name text not null,
  entry_type text not null check (entry_type in ('income', 'expense')),
  parent_id uuid,
  active boolean not null default true,
  source_system text,
  source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, unit_id),
  unique (unit_id, entry_type, name),
  foreign key (parent_id, unit_id)
    references public.financial_categories(id, unit_id) on delete set null (parent_id)
);

-- ---------------------------------------------------------------------------
-- Vendas/comandas
-- Uma venda pode ter vários profissionais (um por item) e vários pagamentos.
-- Adiantamento é apenas um sale_payment comum, com a data real do recebimento,
-- normalmente lançado enquanto a comanda ainda está aberta.
-- ---------------------------------------------------------------------------

create table public.sales (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  client_id uuid,
  appointment_id uuid,
  status text not null default 'open'
    check (status in ('open', 'completed', 'cancelled')),
  opened_at timestamptz not null default now(),
  completed_at timestamptz,
  cancelled_at timestamptz,
  cancellation_reason text,
  subtotal_amount numeric(14,2) not null default 0 check (subtotal_amount >= 0),
  discount_amount numeric(14,2) not null default 0 check (discount_amount >= 0),
  total_amount numeric(14,2) generated always as (
    greatest(subtotal_amount - discount_amount, 0)
  ) stored,
  paid_amount numeric(14,2) not null default 0 check (paid_amount >= 0),
  balance_amount numeric(14,2) generated always as (
    greatest(subtotal_amount - discount_amount, 0) - paid_amount
  ) stored,
  source_total_amount numeric(14,2),
  source_paid_amount numeric(14,2),
  reconciliation_status text not null default 'not_checked' check (
    reconciliation_status in ('not_checked', 'matched', 'difference', 'accepted')
  ),
  notes text,
  source_system text,
  source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  deleted_at timestamptz,
  unique (id, unit_id),
  foreign key (client_id, unit_id)
    references public.clients(id, unit_id) on delete set null (client_id),
  foreign key (appointment_id, unit_id)
    references public.appointments(id, unit_id) on delete set null (appointment_id)
);

alter table public.appointments
  add constraint appointments_sale_fk
  foreign key (sale_id, unit_id)
  references public.sales(id, unit_id)
  on delete set null (sale_id);

create table public.sale_items (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  sale_id uuid not null,
  item_type text not null check (
    item_type in ('service', 'product', 'package', 'package_credit', 'adjustment')
  ),
  service_id uuid,
  product_id uuid,
  package_template_id uuid,
  client_package_id uuid,
  created_client_package_id uuid,
  professional_id uuid,
  description text not null,
  quantity numeric(14,3) not null default 1 check (quantity > 0),
  unit_price numeric(14,2) not null default 0 check (unit_price >= 0),
  discount_amount numeric(14,2) not null default 0 check (discount_amount >= 0),
  line_total numeric(14,2) generated always as (
    greatest(quantity * unit_price - discount_amount, 0)
  ) stored,
  commission_enabled boolean not null default false,
  commission_rate numeric(7,4) not null default 0
    check (commission_rate between 0 and 100),
  commission_amount numeric(14,2) not null default 0 check (commission_amount >= 0),
  stock_deducted_quantity numeric(14,3) not null default 0
    check (stock_deducted_quantity >= 0),
  credit_applied_at timestamptz,
  sort_order integer not null default 0,
  notes text,
  source_system text,
  source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  unique (id, unit_id),
  foreign key (sale_id, unit_id)
    references public.sales(id, unit_id) on delete cascade,
  foreign key (service_id, unit_id)
    references public.services(id, unit_id) on delete set null (service_id),
  foreign key (product_id, unit_id)
    references public.products(id, unit_id) on delete set null (product_id),
  foreign key (package_template_id, unit_id)
    references public.package_templates(id, unit_id) on delete set null (package_template_id),
  foreign key (client_package_id, unit_id)
    references public.client_packages(id, unit_id) on delete set null (client_package_id),
  foreign key (created_client_package_id, unit_id)
    references public.client_packages(id, unit_id) on delete set null (created_client_package_id),
  foreign key (professional_id, unit_id)
    references public.professionals(id, unit_id) on delete set null (professional_id),
  check (item_type <> 'service' or service_id is not null),
  check (item_type <> 'product' or product_id is not null),
  check (item_type <> 'package' or package_template_id is not null),
  check (
    item_type <> 'package_credit'
    or (client_package_id is not null and service_id is not null)
  )
);

alter table public.client_packages
  add constraint client_packages_origin_sale_item_fk
  foreign key (origin_sale_item_id)
  references public.sale_items(id)
  on delete set null;

alter table public.package_credit_uses
  add constraint package_credit_uses_sale_item_fk
  foreign key (sale_item_id, unit_id)
  references public.sale_items(id, unit_id)
  on delete set null (sale_item_id);

alter table public.stock_movements
  add constraint stock_movements_sale_item_fk
  foreign key (sale_item_id, unit_id)
  references public.sale_items(id, unit_id)
  on delete set null (sale_item_id);

-- Trava das regras de comissão no próprio banco:
-- none => sempre zero; gel_50 => 50% só em serviço gel_eligible.
create or replace function public.enforce_sale_item_commission()
returns trigger
language plpgsql
as $$
declare
  v_policy text;
  v_gel boolean := false;
begin
  if new.professional_id is null then
    new.commission_enabled := false;
    new.commission_rate := 0;
    new.commission_amount := 0;
    return new;
  end if;

  select commission_policy into v_policy
  from public.professionals
  where id = new.professional_id and unit_id = new.unit_id;

  if v_policy is null then
    raise exception 'profissional não pertence à unidade da venda';
  end if;

  if v_policy = 'none' then
    new.commission_enabled := false;
    new.commission_rate := 0;
    new.commission_amount := 0;
    return new;
  end if;

  if v_policy = 'gel_50' then
    if new.service_id is not null then
      select gel_eligible into v_gel
      from public.services
      where id = new.service_id and unit_id = new.unit_id;
    end if;

    if new.item_type <> 'service' or not coalesce(v_gel, false) then
      new.commission_enabled := false;
      new.commission_rate := 0;
      new.commission_amount := 0;
      return new;
    end if;

    new.commission_enabled := true;
    new.commission_rate := 50;
  end if;

  if not new.commission_enabled then
    new.commission_rate := 0;
    new.commission_amount := 0;
  else
    new.commission_amount := round(
      greatest(new.quantity * new.unit_price - new.discount_amount, 0)
      * new.commission_rate / 100,
      2
    );
  end if;

  return new;
end;
$$;

create trigger sale_items_enforce_commission
before insert or update of
  item_type, service_id, professional_id, quantity, unit_price,
  discount_amount, commission_enabled, commission_rate
on public.sale_items
for each row execute function public.enforce_sale_item_commission();

create table public.sale_payments (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  sale_id uuid not null,
  payment_method_id uuid,
  payment_method_name text not null,
  financial_account_id uuid,
  amount numeric(14,2) not null check (amount > 0),
  paid_at timestamptz not null default now(),
  installments integer not null default 1 check (installments >= 1),
  status text not null default 'received'
    check (status in ('received', 'refunded', 'void')),
  external_reference text,
  notes text,
  source_system text,
  source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  unique (id, unit_id),
  foreign key (sale_id, unit_id)
    references public.sales(id, unit_id) on delete cascade,
  foreign key (payment_method_id, unit_id)
    references public.payment_methods(id, unit_id) on delete set null (payment_method_id),
  foreign key (financial_account_id, unit_id)
    references public.financial_accounts(id, unit_id) on delete set null (financial_account_id)
);

-- Mantém subtotal/pago da comanda sincronizados com itens e pagamentos.
create or replace function public.refresh_sale_amounts(p_sale_id uuid)
returns void
language plpgsql
as $$
begin
  update public.sales s
     set subtotal_amount = coalesce((
           select sum(i.line_total)
           from public.sale_items i
           where i.sale_id = s.id
         ), 0),
         paid_amount = coalesce((
           select sum(p.amount)
           from public.sale_payments p
           where p.sale_id = s.id and p.status = 'received'
         ), 0),
         updated_at = now()
   where s.id = p_sale_id;
end;
$$;

create or replace function public.sale_child_refresh_amounts()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' then
    perform public.refresh_sale_amounts(old.sale_id);
    return old;
  end if;
  perform public.refresh_sale_amounts(new.sale_id);
  if tg_op = 'UPDATE' and old.sale_id <> new.sale_id then
    perform public.refresh_sale_amounts(old.sale_id);
  end if;
  return new;
end;
$$;

create trigger sale_items_refresh_sale
after insert or update or delete on public.sale_items
for each row execute function public.sale_child_refresh_amounts();

create trigger sale_payments_refresh_sale
after insert or update or delete on public.sale_payments
for each row execute function public.sale_child_refresh_amounts();

-- ---------------------------------------------------------------------------
-- Financeiro
-- Pagamentos de comanda geram receita vinculada (sale_payment_id único),
-- evitando dupla contagem. Despesas e receitas manuais entram direto aqui.
-- Receita recebida não é lucro.
-- ---------------------------------------------------------------------------

create table public.financial_entries (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  entry_type text not null check (entry_type in ('income', 'expense', 'transfer')),
  category_id uuid,
  account_id uuid,
  transfer_account_id uuid,
  supplier_id uuid,
  client_id uuid,
  sale_id uuid,
  sale_payment_id uuid unique,
  description text not null,
  amount numeric(14,2) not null check (amount > 0),
  due_date date,
  paid_at timestamptz,
  status text not null default 'pending'
    check (status in ('pending', 'paid', 'cancelled')),
  payment_method_id uuid,
  payment_method_name text,
  notes text,
  source_system text,
  source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  deleted_at timestamptz,
  unique (id, unit_id),
  foreign key (category_id, unit_id)
    references public.financial_categories(id, unit_id) on delete set null (category_id),
  foreign key (account_id, unit_id)
    references public.financial_accounts(id, unit_id) on delete set null (account_id),
  foreign key (transfer_account_id, unit_id)
    references public.financial_accounts(id, unit_id) on delete set null (transfer_account_id),
  foreign key (supplier_id, unit_id)
    references public.suppliers(id, unit_id) on delete set null (supplier_id),
  foreign key (client_id, unit_id)
    references public.clients(id, unit_id) on delete set null (client_id),
  foreign key (sale_id, unit_id)
    references public.sales(id, unit_id) on delete set null (sale_id),
  foreign key (sale_payment_id, unit_id)
    references public.sale_payments(id, unit_id) on delete cascade,
  foreign key (payment_method_id, unit_id)
    references public.payment_methods(id, unit_id) on delete set null (payment_method_id),
  check (status <> 'paid' or paid_at is not null),
  check (entry_type <> 'transfer' or transfer_account_id is not null)
);

create or replace function public.sync_sale_payment_financial_entry()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' then
    delete from public.financial_entries where sale_payment_id = old.id;
    return old;
  end if;

  if new.status = 'received' then
    insert into public.financial_entries (
      unit_id, entry_type, account_id, client_id, sale_id, sale_payment_id,
      description, amount, due_date, paid_at, status,
      payment_method_id, payment_method_name, source_system, source_id,
      created_by, updated_by
    )
    select
      new.unit_id, 'income', new.financial_account_id, s.client_id, s.id, new.id,
      'Recebimento de comanda', new.amount, new.paid_at::date, new.paid_at, 'paid',
      new.payment_method_id, new.payment_method_name,
      new.source_system,
      case when new.source_id is null then null else new.source_id || ':financial' end,
      new.created_by, new.updated_by
    from public.sales s
    where s.id = new.sale_id
    on conflict (sale_payment_id) do update
      set amount = excluded.amount,
          paid_at = excluded.paid_at,
          due_date = excluded.due_date,
          account_id = excluded.account_id,
          payment_method_id = excluded.payment_method_id,
          payment_method_name = excluded.payment_method_name,
          status = 'paid',
          updated_at = now(),
          updated_by = excluded.updated_by;
  else
    update public.financial_entries
       set status = 'cancelled',
           updated_at = now(),
           updated_by = new.updated_by
     where sale_payment_id = new.id;
  end if;

  return new;
end;
$$;

create trigger sale_payments_sync_financial
after insert or update or delete on public.sale_payments
for each row execute function public.sync_sale_payment_financial_entry();

-- ---------------------------------------------------------------------------
-- Comissões: livro por item + pagamentos agrupados
-- ---------------------------------------------------------------------------

create table public.commission_payouts (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  professional_id uuid not null,
  period_start date,
  period_end date,
  amount numeric(14,2) not null default 0 check (amount >= 0),
  paid_at timestamptz,
  status text not null default 'pending'
    check (status in ('pending', 'paid', 'cancelled')),
  payment_method_name text,
  notes text,
  source_system text,
  source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  unique (id, unit_id),
  foreign key (professional_id, unit_id)
    references public.professionals(id, unit_id) on delete restrict,
  check (period_end is null or period_start is null or period_end >= period_start)
);

create table public.commission_ledger (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  professional_id uuid not null,
  sale_id uuid not null,
  sale_item_id uuid not null unique,
  base_amount numeric(14,2) not null default 0 check (base_amount >= 0),
  rate numeric(7,4) not null default 0 check (rate between 0 and 100),
  amount numeric(14,2) not null default 0 check (amount >= 0),
  earned_at timestamptz not null default now(),
  status text not null default 'pending' check (
    status in (
      'pending', 'paid', 'cancelled', 'adjustment_required', 'reversal_required'
    )
  ),
  payout_id uuid,
  paid_at timestamptz,
  source_system text,
  source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, unit_id),
  foreign key (professional_id, unit_id)
    references public.professionals(id, unit_id) on delete restrict,
  foreign key (sale_id, unit_id)
    references public.sales(id, unit_id) on delete cascade,
  foreign key (sale_item_id, unit_id)
    references public.sale_items(id, unit_id) on delete cascade,
  foreign key (payout_id, unit_id)
    references public.commission_payouts(id, unit_id) on delete set null (payout_id)
);

-- ---------------------------------------------------------------------------
-- Marketing
-- ---------------------------------------------------------------------------

create table public.marketing_templates (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  name text not null,
  channel text not null default 'whatsapp'
    check (channel in ('whatsapp', 'sms', 'email', 'other')),
  body text not null,
  active boolean not null default true,
  source_system text,
  source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  unique (id, unit_id)
);

create table public.marketing_campaigns (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  template_id uuid,
  name text not null,
  audience_filter jsonb not null default '{}'::jsonb,
  scheduled_at timestamptz,
  status text not null default 'draft'
    check (status in ('draft', 'scheduled', 'sending', 'sent', 'cancelled')),
  source_system text,
  source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  unique (id, unit_id),
  foreign key (template_id, unit_id)
    references public.marketing_templates(id, unit_id) on delete set null (template_id)
);

create table public.marketing_messages (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  campaign_id uuid,
  template_id uuid,
  client_id uuid,
  appointment_id uuid,
  channel text not null default 'whatsapp'
    check (channel in ('whatsapp', 'sms', 'email', 'other')),
  recipient text,
  rendered_body text not null,
  status text not null default 'draft' check (
    status in ('draft', 'copied', 'queued', 'sent', 'delivered', 'failed', 'cancelled')
  ),
  sent_at timestamptz,
  error_message text,
  source_system text,
  source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  unique (id, unit_id),
  foreign key (campaign_id, unit_id)
    references public.marketing_campaigns(id, unit_id) on delete set null (campaign_id),
  foreign key (template_id, unit_id)
    references public.marketing_templates(id, unit_id) on delete set null (template_id),
  foreign key (client_id, unit_id)
    references public.clients(id, unit_id) on delete set null (client_id),
  foreign key (appointment_id, unit_id)
    references public.appointments(id, unit_id) on delete set null (appointment_id)
);

-- ---------------------------------------------------------------------------
-- Configurações da unidade
-- ---------------------------------------------------------------------------

create table public.unit_settings (
  unit_id uuid primary key references public.units(id) on delete cascade,
  salon_name text,
  work_days jsonb not null default '[]'::jsonb,
  opens_at time,
  closes_at time,
  slot_interval_minutes integer not null default 30
    check (slot_interval_minutes > 0),
  online_booking_enabled boolean not null default false,
  online_booking_min_notice_hours integer not null default 2
    check (online_booking_min_notice_hours >= 0),
  online_booking_max_days integer not null default 60
    check (online_booking_max_days > 0),
  confirmation_template text,
  branding jsonb not null default '{}'::jsonb,
  policies jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);

-- ---------------------------------------------------------------------------
-- Auditoria
-- ---------------------------------------------------------------------------

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid references public.units(id) on delete set null,
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  before_data jsonb,
  after_data jsonb,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create or replace function public.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_before jsonb;
  v_after jsonb;
  v_unit_id uuid;
  v_entity_id uuid;
begin
  if tg_op <> 'INSERT' then
    v_before := to_jsonb(old);
  end if;
  if tg_op <> 'DELETE' then
    v_after := to_jsonb(new);
  end if;

  v_unit_id := coalesce(
    nullif(coalesce(v_after ->> 'unit_id', v_before ->> 'unit_id'), '')::uuid,
    case when tg_table_name = 'units'
      then nullif(coalesce(v_after ->> 'id', v_before ->> 'id'), '')::uuid
    end
  );
  v_entity_id := nullif(coalesce(v_after ->> 'id', v_before ->> 'id'), '')::uuid;

  insert into public.audit_logs (
    unit_id, actor_id, action, entity_type, entity_id, before_data, after_data
  ) values (
    v_unit_id, auth.uid(), lower(tg_op), tg_table_name, v_entity_id,
    v_before, v_after
  );

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Importação/migração
-- raw_payload pode conter dados pessoais: acesso somente admin/service role,
-- retenção curta e nunca versionar exportações no GitHub.
-- ---------------------------------------------------------------------------

create table public.import_batches (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  source_system text not null default 'corthy',
  source_label text,
  status text not null default 'draft' check (
    status in ('draft', 'validating', 'ready', 'importing', 'completed', 'failed', 'rolled_back')
  ),
  started_at timestamptz,
  finished_at timestamptz,
  totals jsonb not null default '{}'::jsonb,
  reconciliation jsonb not null default '{}'::jsonb,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  unique (id, unit_id)
);

create table public.import_records (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  batch_id uuid not null,
  entity_type text not null,
  source_system text not null default 'corthy',
  source_id text not null,
  source_hash text,
  raw_payload jsonb not null default '{}'::jsonb,
  normalized_payload jsonb not null default '{}'::jsonb,
  target_table text,
  target_id uuid,
  status text not null default 'pending' check (
    status in ('pending', 'validated', 'imported', 'skipped', 'duplicate', 'error')
  ),
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (batch_id, unit_id)
    references public.import_batches(id, unit_id) on delete cascade,
  unique (unit_id, source_system, entity_type, source_id)
);

-- ---------------------------------------------------------------------------
-- Concluir / reabrir / cancelar comanda
-- Estoque e crédito de pacote baixam uma única vez por item. Reabrir não
-- estorna; concluir de novo só aplica a diferença de quantidade, se houver.
-- Cancelar estorna estoque/crédito e marca comissão para reversão se já paga.
-- ---------------------------------------------------------------------------

create or replace function public.sync_sale_commissions(p_sale_id uuid)
returns void
language plpgsql
as $$
begin
  insert into public.commission_ledger (
    unit_id, professional_id, sale_id, sale_item_id,
    base_amount, rate, amount, earned_at, status, source_system, source_id
  )
  select
    i.unit_id, i.professional_id, i.sale_id, i.id,
    i.line_total, i.commission_rate, i.commission_amount, now(), 'pending',
    i.source_system,
    case when i.source_id is null then null else i.source_id || ':commission' end
  from public.sale_items i
  where i.sale_id = p_sale_id
    and i.professional_id is not null
    and i.commission_amount > 0
  on conflict (sale_item_id) do update
    set professional_id = excluded.professional_id,
        base_amount = excluded.base_amount,
        rate = excluded.rate,
        amount = case
          when public.commission_ledger.status = 'paid'
            then public.commission_ledger.amount
          else excluded.amount
        end,
        status = case
          when public.commission_ledger.status = 'paid'
               and public.commission_ledger.amount <> excluded.amount
            then 'adjustment_required'
          when public.commission_ledger.status in ('cancelled', 'reversal_required')
            then 'pending'
          else public.commission_ledger.status
        end,
        updated_at = now();

  update public.commission_ledger l
     set status = case
           when l.status = 'paid' then 'reversal_required'
           else 'cancelled'
         end,
         updated_at = now()
   where l.sale_id = p_sale_id
     and not exists (
       select 1
       from public.sale_items i
       where i.id = l.sale_item_id
         and i.professional_id is not null
         and i.commission_amount > 0
     );
end;
$$;

create or replace function public.conclude_sale(p_sale_id uuid)
returns public.sales
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sale public.sales;
  v_item public.sale_items;
  v_delta numeric(14,3);
  v_package_id uuid;
  v_balance public.client_package_balances;
begin
  select * into v_sale
  from public.sales
  where id = p_sale_id
  for update;

  if not found then
    raise exception 'comanda não encontrada';
  end if;

  if auth.uid() is not null and not public.can_operate_unit(v_sale.unit_id) then
    raise exception 'sem permissão para concluir comanda nesta unidade';
  end if;

  if v_sale.status = 'completed' then
    return v_sale;
  end if;
  if v_sale.status = 'cancelled' then
    raise exception 'comanda cancelada não pode ser concluída';
  end if;

  for v_item in
    select * from public.sale_items
    where sale_id = p_sale_id
    order by sort_order, created_at
    for update
  loop
    -- Produto: aplica somente a diferença ainda não baixada.
    if v_item.item_type = 'product' and v_item.product_id is not null then
      v_delta := v_item.quantity - v_item.stock_deducted_quantity;
      if v_delta <> 0 then
        insert into public.stock_movements (
          unit_id, product_id, movement_type, quantity_delta, reason,
          sale_item_id, idempotency_key, created_by
        ) values (
          v_item.unit_id, v_item.product_id,
          case when v_delta > 0 then 'sale' else 'sale_reversal' end,
          -v_delta,
          'Baixa/ajuste da comanda ' || p_sale_id::text,
          v_item.id,
          'sale-item:' || v_item.id::text || ':stock:'
            || v_item.stock_deducted_quantity::text || '->' || v_item.quantity::text,
          auth.uid()
        )
        on conflict (idempotency_key) do nothing;

        update public.sale_items
           set stock_deducted_quantity = v_item.quantity,
               updated_at = now(),
               updated_by = auth.uid()
         where id = v_item.id;
      end if;
    end if;

    -- Pacote vendido: cria o pacote da cliente uma única vez.
    if v_item.item_type = 'package'
       and v_item.package_template_id is not null
       and v_item.created_client_package_id is null then
      if v_sale.client_id is null then
        raise exception 'venda de pacote exige cliente';
      end if;

      insert into public.client_packages (
        unit_id, client_id, package_template_id, name, purchased_at,
        valid_from, valid_until, price_paid, status, origin_sale_item_id,
        source_system, source_id, created_by, updated_by
      )
      select
        v_item.unit_id, v_sale.client_id, t.id, t.name, now(),
        current_date,
        case when t.validity_days is null then null
             else current_date + t.validity_days end,
        v_item.line_total, 'active', v_item.id,
        v_item.source_system,
        case when v_item.source_id is null then null
             else v_item.source_id || ':client-package' end,
        auth.uid(), auth.uid()
      from public.package_templates t
      where t.id = v_item.package_template_id
        and t.unit_id = v_item.unit_id
      returning id into v_package_id;

      if v_package_id is null then
        raise exception 'modelo de pacote não encontrado';
      end if;

      insert into public.client_package_balances (
        unit_id, client_package_id, service_id, total_credits, used_credits
      )
      select
        v_item.unit_id, v_package_id, ti.service_id,
        ti.credits * v_item.quantity, 0
      from public.package_template_items ti
      where ti.package_template_id = v_item.package_template_id
        and ti.unit_id = v_item.unit_id;

      update public.sale_items
         set created_client_package_id = v_package_id,
             updated_at = now(),
             updated_by = auth.uid()
       where id = v_item.id;
    end if;

    -- Crédito de pacote: uso único por item, protegido por unique(sale_item_id).
    if v_item.item_type = 'package_credit'
       and v_item.client_package_id is not null
       and v_item.service_id is not null
       and v_item.credit_applied_at is null then
      select * into v_balance
      from public.client_package_balances
      where client_package_id = v_item.client_package_id
        and service_id = v_item.service_id
        and unit_id = v_item.unit_id
      for update;

      if not found then
        raise exception 'saldo de pacote não encontrado para o serviço';
      end if;
      if v_balance.used_credits + v_item.quantity > v_balance.total_credits then
        raise exception 'créditos de pacote insuficientes';
      end if;

      insert into public.package_credit_uses (
        unit_id, client_package_id, balance_id, service_id, sale_item_id,
        appointment_id, credits, idempotency_key, source_system, source_id,
        created_by
      ) values (
        v_item.unit_id, v_item.client_package_id, v_balance.id,
        v_item.service_id, v_item.id, v_sale.appointment_id, v_item.quantity,
        'sale-item:' || v_item.id::text || ':package-credit',
        v_item.source_system,
        case when v_item.source_id is null then null
             else v_item.source_id || ':credit-use' end,
        auth.uid()
      )
      on conflict (sale_item_id) do nothing;

      if found then
        update public.client_package_balances
           set used_credits = used_credits + v_item.quantity,
               updated_at = now()
         where id = v_balance.id;
      end if;

      update public.sale_items
         set credit_applied_at = now(),
             updated_at = now(),
             updated_by = auth.uid()
       where id = v_item.id;
    end if;
  end loop;

  perform public.sync_sale_commissions(p_sale_id);

  update public.sales
     set status = 'completed',
         completed_at = coalesce(completed_at, now()),
         updated_at = now(),
         updated_by = auth.uid()
   where id = p_sale_id
  returning * into v_sale;

  if v_sale.appointment_id is not null then
    update public.appointments
       set status = 'completed',
           completed_at = coalesce(completed_at, now()),
           sale_id = p_sale_id,
           updated_at = now(),
           updated_by = auth.uid()
     where id = v_sale.appointment_id
       and status not in ('cancelled', 'no_show');
  end if;

  return v_sale;
end;
$$;

create or replace function public.reopen_sale(p_sale_id uuid)
returns public.sales
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sale public.sales;
begin
  select * into v_sale from public.sales where id = p_sale_id for update;
  if not found then
    raise exception 'comanda não encontrada';
  end if;
  if auth.uid() is not null and not public.can_operate_unit(v_sale.unit_id) then
    raise exception 'sem permissão para reabrir comanda nesta unidade';
  end if;
  if v_sale.status = 'cancelled' then
    raise exception 'comanda cancelada não pode ser reaberta';
  end if;

  update public.sales
     set status = 'open',
         completed_at = null,
         updated_at = now(),
         updated_by = auth.uid()
   where id = p_sale_id
  returning * into v_sale;
  return v_sale;
end;
$$;

create or replace function public.cancel_sale(
  p_sale_id uuid,
  p_reason text default null
)
returns public.sales
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sale public.sales;
  v_item public.sale_items;
  v_use public.package_credit_uses;
begin
  select * into v_sale from public.sales where id = p_sale_id for update;
  if not found then
    raise exception 'comanda não encontrada';
  end if;
  if auth.uid() is not null and not public.can_operate_unit(v_sale.unit_id) then
    raise exception 'sem permissão para cancelar comanda nesta unidade';
  end if;
  if v_sale.status = 'cancelled' then
    return v_sale;
  end if;

  for v_item in
    select * from public.sale_items where sale_id = p_sale_id for update
  loop
    if v_item.stock_deducted_quantity > 0 and v_item.product_id is not null then
      insert into public.stock_movements (
        unit_id, product_id, movement_type, quantity_delta, reason,
        sale_item_id, idempotency_key, created_by
      ) values (
        v_item.unit_id, v_item.product_id, 'sale_reversal',
        v_item.stock_deducted_quantity,
        'Estorno por cancelamento da comanda ' || p_sale_id::text,
        v_item.id,
        'sale-item:' || v_item.id::text || ':stock-cancel:'
          || v_item.stock_deducted_quantity::text,
        auth.uid()
      )
      on conflict (idempotency_key) do nothing;

      update public.sale_items
         set stock_deducted_quantity = 0,
             updated_at = now(),
             updated_by = auth.uid()
       where id = v_item.id;
    end if;

    for v_use in
      select * from public.package_credit_uses
      where sale_item_id = v_item.id and reversed_at is null
      for update
    loop
      update public.client_package_balances
         set used_credits = greatest(used_credits - v_use.credits, 0),
             updated_at = now()
       where id = v_use.balance_id;

      update public.package_credit_uses
         set reversed_at = now(),
             reversal_reason = coalesce(p_reason, 'Comanda cancelada')
       where id = v_use.id;
    end loop;

    if v_item.credit_applied_at is not null then
      update public.sale_items
         set credit_applied_at = null,
             updated_at = now(),
             updated_by = auth.uid()
       where id = v_item.id;
    end if;

    -- Pacote criado pela venda só é cancelado se nenhum crédito foi usado.
    if v_item.created_client_package_id is not null then
      update public.client_packages cp
         set status = 'cancelled',
             updated_at = now(),
             updated_by = auth.uid()
       where cp.id = v_item.created_client_package_id
         and not exists (
           select 1
           from public.client_package_balances b
           where b.client_package_id = cp.id and b.used_credits > 0
         );
    end if;
  end loop;

  update public.commission_ledger
     set status = case
           when status = 'paid' then 'reversal_required'
           else 'cancelled'
         end,
         updated_at = now()
   where sale_id = p_sale_id
     and status <> 'cancelled';

  update public.sales
     set status = 'cancelled',
         cancelled_at = now(),
         cancellation_reason = p_reason,
         updated_at = now(),
         updated_by = auth.uid()
   where id = p_sale_id
  returning * into v_sale;

  return v_sale;
end;
$$;

-- ---------------------------------------------------------------------------
-- updated_at + auditoria nas tabelas principais
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array[
    'units', 'profiles', 'unit_memberships', 'professionals',
    'professional_schedules', 'professional_time_off', 'clients',
    'client_tags', 'service_categories', 'services', 'professional_services',
    'suppliers', 'product_categories', 'products', 'package_templates',
    'package_template_items', 'client_packages', 'client_package_balances',
    'appointments', 'appointment_items', 'online_booking_requests',
    'payment_methods', 'financial_accounts', 'financial_categories',
    'sales', 'sale_items', 'sale_payments', 'financial_entries',
    'commission_payouts', 'commission_ledger', 'marketing_templates',
    'marketing_campaigns', 'marketing_messages', 'unit_settings',
    'import_batches', 'import_records'
  ]
  loop
    execute format(
      'create trigger %I_set_updated_at before update on public.%I '
      'for each row execute function public.set_updated_at()',
      t, t
    );
  end loop;

  foreach t in array array[
    'units', 'unit_memberships', 'professionals', 'clients', 'services',
    'suppliers', 'products', 'package_templates', 'client_packages',
    'appointments', 'sales', 'sale_items', 'sale_payments',
    'financial_entries', 'commission_payouts', 'commission_ledger',
    'unit_settings', 'import_batches'
  ]
  loop
    execute format(
      'create trigger %I_audit after insert or update or delete on public.%I '
      'for each row execute function public.audit_row_change()',
      t, t
    );
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Índices operacionais e unicidade dos IDs de origem
-- ---------------------------------------------------------------------------

create index professionals_unit_active_idx
  on public.professionals (unit_id, active, name);
create index clients_unit_name_idx
  on public.clients (unit_id, name) where deleted_at is null;
create index clients_unit_phone_digits_idx
  on public.clients (unit_id, phone_digits) where phone_digits is not null;
create index services_unit_active_idx
  on public.services (unit_id, active, sort_order, name);
create index products_unit_active_idx
  on public.products (unit_id, active, name);
create index products_unit_stock_idx
  on public.products (unit_id, stock_quantity, minimum_stock)
  where active and track_stock;
create index stock_movements_product_time_idx
  on public.stock_movements (unit_id, product_id, occurred_at desc);
create index appointments_unit_time_idx
  on public.appointments (unit_id, starts_at, status)
  where deleted_at is null;
create index appointments_professional_time_idx
  on public.appointments (unit_id, professional_id, starts_at)
  where deleted_at is null;
create index appointments_client_time_idx
  on public.appointments (unit_id, client_id, starts_at desc)
  where client_id is not null;
create index sales_unit_status_opened_idx
  on public.sales (unit_id, status, opened_at desc)
  where deleted_at is null;
create index sales_client_opened_idx
  on public.sales (unit_id, client_id, opened_at desc)
  where client_id is not null;
create index sale_items_sale_idx
  on public.sale_items (sale_id, sort_order, created_at);
create index sale_items_professional_idx
  on public.sale_items (unit_id, professional_id, created_at desc)
  where professional_id is not null;
create index sale_payments_paid_idx
  on public.sale_payments (unit_id, paid_at desc, status);
create index financial_entries_unit_paid_idx
  on public.financial_entries (unit_id, paid_at desc, entry_type, status)
  where deleted_at is null;
create index financial_entries_due_idx
  on public.financial_entries (unit_id, due_date, status)
  where status = 'pending' and deleted_at is null;
create index commission_ledger_professional_idx
  on public.commission_ledger (unit_id, professional_id, earned_at desc, status);
create index client_packages_client_idx
  on public.client_packages (unit_id, client_id, status, valid_until);
create index audit_logs_unit_time_idx
  on public.audit_logs (unit_id, created_at desc);
create index import_records_batch_status_idx
  on public.import_records (batch_id, status, entity_type);

do $$
declare
  t text;
begin
  foreach t in array array[
    'professionals', 'clients', 'service_categories', 'services', 'suppliers',
    'product_categories', 'products', 'package_templates', 'client_packages',
    'appointments', 'appointment_items', 'payment_methods',
    'financial_accounts', 'financial_categories', 'sales', 'sale_items',
    'sale_payments', 'financial_entries', 'commission_payouts',
    'commission_ledger', 'marketing_templates', 'marketing_campaigns',
    'marketing_messages'
  ]
  loop
    execute format(
      'create unique index %I_source_unique_idx on public.%I '
      '(unit_id, source_system, source_id) '
      'where source_system is not null and source_id is not null',
      t, t
    );
  end loop;
end;
$$;

create unique index units_source_unique_idx
  on public.units (source_system, source_id)
  where source_system is not null and source_id is not null;

create unique index stock_movements_source_unique_idx
  on public.stock_movements (unit_id, source_system, source_id)
  where source_system is not null and source_id is not null;

create unique index package_credit_uses_source_unique_idx
  on public.package_credit_uses (unit_id, source_system, source_id)
  where source_system is not null and source_id is not null;

-- ---------------------------------------------------------------------------
-- Views de leitura (security_invoker: respeitam o RLS de quem consulta)
-- ---------------------------------------------------------------------------

create view public.sale_totals
with (security_invoker = true) as
select
  s.id as sale_id,
  s.unit_id,
  s.client_id,
  s.status,
  s.opened_at,
  s.completed_at,
  coalesce(sum(distinct_items.line_total), 0) as items_total,
  s.discount_amount,
  s.total_amount,
  coalesce(sum(distinct_payments.amount), 0) as received_total,
  s.balance_amount,
  greatest(-s.balance_amount, 0) as change_or_credit_amount
from public.sales s
left join lateral (
  select sum(i.line_total) as line_total
  from public.sale_items i
  where i.sale_id = s.id
) distinct_items on true
left join lateral (
  select sum(p.amount) as amount
  from public.sale_payments p
  where p.sale_id = s.id and p.status = 'received'
) distinct_payments on true
where s.deleted_at is null
group by s.id;

create view public.client_balances
with (security_invoker = true) as
select
  c.unit_id,
  c.id as client_id,
  c.name,
  coalesce(sum(s.balance_amount) filter (where s.balance_amount > 0), 0)
    as amount_due,
  coalesce(sum(-s.balance_amount) filter (where s.balance_amount < 0), 0)
    as credit_balance,
  count(s.id) filter (where s.status = 'open') as open_sales
from public.clients c
left join public.sales s
  on s.client_id = c.id
 and s.unit_id = c.unit_id
 and s.status <> 'cancelled'
 and s.deleted_at is null
where c.deleted_at is null
group by c.unit_id, c.id, c.name;

create view public.stock_position
with (security_invoker = true) as
select
  p.unit_id,
  p.id as product_id,
  p.name,
  p.category_id,
  p.supplier_id,
  p.stock_quantity,
  p.minimum_stock,
  p.cost_price,
  p.sale_price,
  p.stock_quantity * p.cost_price as stock_cost_value,
  case
    when p.stock_quantity < 0 then 'negative'
    when p.stock_quantity = 0 then 'zero'
    when p.stock_quantity <= p.minimum_stock then 'low'
    else 'ok'
  end as stock_status
from public.products p
where p.deleted_at is null and p.active and p.track_stock;

create view public.package_balance_summary
with (security_invoker = true) as
select
  cp.unit_id,
  cp.id as client_package_id,
  cp.client_id,
  cp.name,
  cp.status,
  cp.valid_until,
  b.service_id,
  b.total_credits,
  b.used_credits,
  b.total_credits - b.used_credits as remaining_credits
from public.client_packages cp
join public.client_package_balances b
  on b.client_package_id = cp.id and b.unit_id = cp.unit_id
where cp.deleted_at is null;

create view public.commission_summary
with (security_invoker = true) as
select
  unit_id,
  professional_id,
  date_trunc('month', earned_at)::date as month_start,
  status,
  count(*) as entries,
  sum(base_amount) as base_total,
  sum(amount) as commission_total
from public.commission_ledger
group by unit_id, professional_id, date_trunc('month', earned_at)::date, status;

create view public.financial_monthly_summary
with (security_invoker = true) as
select
  unit_id,
  date_trunc('month', paid_at)::date as month_start,
  entry_type,
  count(*) as entries,
  sum(amount) as total_amount
from public.financial_entries
where status = 'paid' and paid_at is not null and deleted_at is null
group by unit_id, date_trunc('month', paid_at)::date, entry_type;

-- Catálogo público mínimo: sem custo, estoque interno, clientes ou financeiro.
-- security_invoker=false é intencional aqui e limitado às colunas abaixo.
create view public.public_units
with (security_invoker = false) as
select id, name, slug, phone, whatsapp, email, address, timezone
from public.units
where active;

create view public.public_services
with (security_invoker = false) as
select
  s.id, s.unit_id, s.category_id, s.name, s.description,
  s.duration_minutes, s.price, s.sort_order
from public.services s
join public.units u on u.id = s.unit_id and u.active
where s.active and s.online_bookable and s.deleted_at is null;

create view public.public_professionals
with (security_invoker = false) as
select p.id, p.unit_id, p.name, p.role_title, p.specialties, p.color
from public.professionals p
join public.units u on u.id = p.unit_id and u.active
where p.active and p.online_bookable and p.deleted_at is null;

create view public.public_products
with (security_invoker = false) as
select
  p.id, p.unit_id, p.category_id, p.name, p.description, p.sale_price
from public.products p
join public.units u on u.id = p.unit_id and u.active
where p.active and p.show_in_catalog and p.deleted_at is null;

commit;
