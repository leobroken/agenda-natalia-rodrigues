-- Agenda Natália Rodrigues — Row Level Security (Supabase/Postgres)
-- Execute depois de 001_schema.sql.
--
-- Papéis por unidade:
--   admin        acesso total à unidade
--   reception    operação do salão (agenda, clientes, comandas, pacotes)
--   professional somente a própria agenda/atendimentos e a própria comissão
--
-- Financeiro geral não é liberado ao profissional, salvo se o admin marcar
-- can_view_financials/can_manage_financials na membership daquela unidade.
-- A service_role do Supabase ignora RLS e deve ficar somente no servidor/
-- importador; nunca exponha essa chave no navegador ou no GitHub.

begin;

-- ---------------------------------------------------------------------------
-- Helpers adicionais
-- ---------------------------------------------------------------------------

create or replace function public.professional_can_see_client(
  p_unit_id uuid,
  p_client_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_client_id is not null
     and public.current_professional_id(p_unit_id) is not null
     and (
       exists (
         select 1
         from public.appointments a
         where a.unit_id = p_unit_id
           and a.client_id = p_client_id
           and a.professional_id = public.current_professional_id(p_unit_id)
           and a.deleted_at is null
       )
       or exists (
         select 1
         from public.sales s
         join public.sale_items i
           on i.sale_id = s.id and i.unit_id = s.unit_id
         where s.unit_id = p_unit_id
           and s.client_id = p_client_id
           and i.professional_id = public.current_professional_id(p_unit_id)
           and s.deleted_at is null
       )
     );
$$;

create or replace function public.can_view_financials(p_unit_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.has_unit_permission(p_unit_id, 'view_financials');
$$;

create or replace function public.can_manage_financials(p_unit_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.has_unit_permission(p_unit_id, 'manage_financials');
$$;

create or replace function public.online_booking_enabled(p_unit_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.units u
    join public.unit_settings s on s.unit_id = u.id
    where u.id = p_unit_id
      and u.active
      and s.online_booking_enabled
  );
$$;

-- ---------------------------------------------------------------------------
-- Ativar RLS em todas as tabelas da aplicação
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array[
    'units', 'profiles', 'unit_memberships', 'professionals',
    'professional_schedules', 'professional_time_off', 'clients',
    'client_tags', 'client_tag_assignments', 'service_categories', 'services',
    'professional_services', 'suppliers', 'product_categories', 'products',
    'stock_movements', 'package_templates', 'package_template_items',
    'client_packages', 'client_package_balances', 'package_credit_uses',
    'appointments', 'appointment_items', 'online_booking_requests',
    'payment_methods', 'financial_accounts', 'financial_categories', 'sales',
    'sale_items', 'sale_payments', 'financial_entries', 'commission_payouts',
    'commission_ledger', 'marketing_templates', 'marketing_campaigns',
    'marketing_messages', 'unit_settings', 'audit_logs', 'import_batches',
    'import_records'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
  end loop;
end;
$$;

-- Grants são a primeira porta; as policies abaixo decidem linha a linha.
revoke all on all tables in schema public from anon;
grant select, insert, update, delete
  on all tables in schema public
  to authenticated;

-- Perfil: usuário altera só dados pessoais básicos, não o próprio active.
revoke update on public.profiles from authenticated;
grant update (display_name, phone, avatar_url)
  on public.profiles to authenticated;

grant select on
  public.sale_totals,
  public.client_balances,
  public.stock_position,
  public.package_balance_summary,
  public.commission_summary,
  public.financial_monthly_summary
to authenticated;

grant select on
  public.public_units,
  public.public_services,
  public.public_professionals,
  public.public_products
to anon, authenticated;

grant insert on public.online_booking_requests to anon;
grant execute on function public.online_booking_enabled(uuid) to anon, authenticated;

revoke execute on function
  public.unit_role(uuid),
  public.is_unit_member(uuid),
  public.is_unit_admin(uuid),
  public.can_operate_unit(uuid),
  public.has_unit_permission(uuid, text),
  public.current_professional_id(uuid),
  public.is_own_professional(uuid, uuid),
  public.professional_can_see_client(uuid, uuid),
  public.can_view_financials(uuid),
  public.can_manage_financials(uuid),
  public.conclude_sale(uuid),
  public.reopen_sale(uuid),
  public.cancel_sale(uuid, text)
from public, anon;

grant execute on function
  public.unit_role(uuid),
  public.is_unit_member(uuid),
  public.is_unit_admin(uuid),
  public.can_operate_unit(uuid),
  public.has_unit_permission(uuid, text),
  public.current_professional_id(uuid),
  public.is_own_professional(uuid, uuid),
  public.professional_can_see_client(uuid, uuid),
  public.can_view_financials(uuid),
  public.can_manage_financials(uuid),
  public.conclude_sale(uuid),
  public.reopen_sale(uuid),
  public.cancel_sale(uuid, text)
to authenticated;

-- ---------------------------------------------------------------------------
-- Unidades, perfis e memberships
-- ---------------------------------------------------------------------------

create policy units_select_member
on public.units for select to authenticated
using (public.is_unit_member(id));

create policy units_update_admin
on public.units for update to authenticated
using (public.is_unit_admin(id))
with check (public.is_unit_admin(id));

create policy profiles_select_self_or_team
on public.profiles for select to authenticated
using (
  id = auth.uid()
  or exists (
    select 1
    from public.unit_memberships m
    where m.user_id = profiles.id
      and public.can_operate_unit(m.unit_id)
  )
);

create policy profiles_insert_self
on public.profiles for insert to authenticated
with check (id = auth.uid());

create policy profiles_update_self
on public.profiles for update to authenticated
using (id = auth.uid())
with check (id = auth.uid());

create policy memberships_select_self_or_admin
on public.unit_memberships for select to authenticated
using (user_id = auth.uid() or public.is_unit_admin(unit_id));

create policy memberships_insert_admin
on public.unit_memberships for insert to authenticated
with check (public.is_unit_admin(unit_id));

create policy memberships_update_admin
on public.unit_memberships for update to authenticated
using (public.is_unit_admin(unit_id))
with check (public.is_unit_admin(unit_id));

create policy memberships_delete_admin
on public.unit_memberships for delete to authenticated
using (public.is_unit_admin(unit_id));

-- ---------------------------------------------------------------------------
-- Profissionais e catálogo de serviços
-- ---------------------------------------------------------------------------

create policy professionals_select_member
on public.professionals for select to authenticated
using (public.is_unit_member(unit_id));

create policy professionals_write_catalog
on public.professionals for insert to authenticated
with check (public.has_unit_permission(unit_id, 'manage_catalog'));

create policy professionals_update_catalog
on public.professionals for update to authenticated
using (public.has_unit_permission(unit_id, 'manage_catalog'))
with check (public.has_unit_permission(unit_id, 'manage_catalog'));

create policy professionals_delete_admin
on public.professionals for delete to authenticated
using (public.is_unit_admin(unit_id));

create policy professional_schedules_select_member
on public.professional_schedules for select to authenticated
using (public.is_unit_member(unit_id));

create policy professional_schedules_write_catalog
on public.professional_schedules for insert to authenticated
with check (public.has_unit_permission(unit_id, 'manage_catalog'));

create policy professional_schedules_update_catalog
on public.professional_schedules for update to authenticated
using (public.has_unit_permission(unit_id, 'manage_catalog'))
with check (public.has_unit_permission(unit_id, 'manage_catalog'));

create policy professional_schedules_delete_catalog
on public.professional_schedules for delete to authenticated
using (public.has_unit_permission(unit_id, 'manage_catalog'));

create policy professional_time_off_select_member
on public.professional_time_off for select to authenticated
using (public.is_unit_member(unit_id));

create policy professional_time_off_insert
on public.professional_time_off for insert to authenticated
with check (
  public.can_operate_unit(unit_id)
  or public.is_own_professional(unit_id, professional_id)
);

create policy professional_time_off_update
on public.professional_time_off for update to authenticated
using (
  public.can_operate_unit(unit_id)
  or public.is_own_professional(unit_id, professional_id)
)
with check (
  public.can_operate_unit(unit_id)
  or public.is_own_professional(unit_id, professional_id)
);

create policy professional_time_off_delete
on public.professional_time_off for delete to authenticated
using (
  public.can_operate_unit(unit_id)
  or public.is_own_professional(unit_id, professional_id)
);

create policy service_categories_select_member
on public.service_categories for select to authenticated
using (public.is_unit_member(unit_id));

create policy service_categories_write_catalog
on public.service_categories for insert to authenticated
with check (public.has_unit_permission(unit_id, 'manage_catalog'));

create policy service_categories_update_catalog
on public.service_categories for update to authenticated
using (public.has_unit_permission(unit_id, 'manage_catalog'))
with check (public.has_unit_permission(unit_id, 'manage_catalog'));

create policy service_categories_delete_admin
on public.service_categories for delete to authenticated
using (public.is_unit_admin(unit_id));

create policy services_select_member
on public.services for select to authenticated
using (public.is_unit_member(unit_id));

create policy services_write_catalog
on public.services for insert to authenticated
with check (public.has_unit_permission(unit_id, 'manage_catalog'));

create policy services_update_catalog
on public.services for update to authenticated
using (public.has_unit_permission(unit_id, 'manage_catalog'))
with check (public.has_unit_permission(unit_id, 'manage_catalog'));

create policy services_delete_admin
on public.services for delete to authenticated
using (public.is_unit_admin(unit_id));

create policy professional_services_select_member
on public.professional_services for select to authenticated
using (public.is_unit_member(unit_id));

create policy professional_services_write_catalog
on public.professional_services for insert to authenticated
with check (public.has_unit_permission(unit_id, 'manage_catalog'));

create policy professional_services_update_catalog
on public.professional_services for update to authenticated
using (public.has_unit_permission(unit_id, 'manage_catalog'))
with check (public.has_unit_permission(unit_id, 'manage_catalog'));

create policy professional_services_delete_catalog
on public.professional_services for delete to authenticated
using (public.has_unit_permission(unit_id, 'manage_catalog'));

-- ---------------------------------------------------------------------------
-- Clientes
-- Profissional vê somente clientes ligados aos próprios atendimentos/itens.
-- ---------------------------------------------------------------------------

create policy clients_select
on public.clients for select to authenticated
using (
  public.can_operate_unit(unit_id)
  or public.professional_can_see_client(unit_id, id)
);

create policy clients_insert_operate
on public.clients for insert to authenticated
with check (public.can_operate_unit(unit_id));

create policy clients_update_operate
on public.clients for update to authenticated
using (public.can_operate_unit(unit_id))
with check (public.can_operate_unit(unit_id));

create policy clients_delete_admin
on public.clients for delete to authenticated
using (public.is_unit_admin(unit_id));

create policy client_tags_select_member
on public.client_tags for select to authenticated
using (public.is_unit_member(unit_id));

create policy client_tags_write_operate
on public.client_tags for insert to authenticated
with check (public.can_operate_unit(unit_id));

create policy client_tags_update_operate
on public.client_tags for update to authenticated
using (public.can_operate_unit(unit_id))
with check (public.can_operate_unit(unit_id));

create policy client_tags_delete_admin
on public.client_tags for delete to authenticated
using (public.is_unit_admin(unit_id));

create policy client_tag_assignments_select
on public.client_tag_assignments for select to authenticated
using (
  public.can_operate_unit(unit_id)
  or public.professional_can_see_client(unit_id, client_id)
);

create policy client_tag_assignments_write_operate
on public.client_tag_assignments for insert to authenticated
with check (public.can_operate_unit(unit_id));

create policy client_tag_assignments_delete_operate
on public.client_tag_assignments for delete to authenticated
using (public.can_operate_unit(unit_id));

-- ---------------------------------------------------------------------------
-- Fornecedores, produtos e estoque
-- Profissional não lê products direto (custo); usa public_products quando
-- o item estiver no catálogo.
-- ---------------------------------------------------------------------------

create policy suppliers_select
on public.suppliers for select to authenticated
using (
  public.can_operate_unit(unit_id)
  or public.has_unit_permission(unit_id, 'manage_stock')
);

create policy suppliers_write_stock
on public.suppliers for insert to authenticated
with check (public.has_unit_permission(unit_id, 'manage_stock'));

create policy suppliers_update_stock
on public.suppliers for update to authenticated
using (public.has_unit_permission(unit_id, 'manage_stock'))
with check (public.has_unit_permission(unit_id, 'manage_stock'));

create policy suppliers_delete_admin
on public.suppliers for delete to authenticated
using (public.is_unit_admin(unit_id));

create policy product_categories_select_member
on public.product_categories for select to authenticated
using (public.is_unit_member(unit_id));

create policy product_categories_write_stock
on public.product_categories for insert to authenticated
with check (
  public.has_unit_permission(unit_id, 'manage_stock')
  or public.has_unit_permission(unit_id, 'manage_catalog')
);

create policy product_categories_update_stock
on public.product_categories for update to authenticated
using (
  public.has_unit_permission(unit_id, 'manage_stock')
  or public.has_unit_permission(unit_id, 'manage_catalog')
)
with check (
  public.has_unit_permission(unit_id, 'manage_stock')
  or public.has_unit_permission(unit_id, 'manage_catalog')
);

create policy product_categories_delete_admin
on public.product_categories for delete to authenticated
using (public.is_unit_admin(unit_id));

create policy products_select_operate_or_stock
on public.products for select to authenticated
using (
  public.can_operate_unit(unit_id)
  or public.has_unit_permission(unit_id, 'manage_stock')
);

create policy products_write_stock
on public.products for insert to authenticated
with check (public.has_unit_permission(unit_id, 'manage_stock'));

create policy products_update_stock
on public.products for update to authenticated
using (public.has_unit_permission(unit_id, 'manage_stock'))
with check (public.has_unit_permission(unit_id, 'manage_stock'));

create policy products_delete_admin
on public.products for delete to authenticated
using (public.is_unit_admin(unit_id));

create policy stock_movements_select_operate_or_stock
on public.stock_movements for select to authenticated
using (
  public.can_operate_unit(unit_id)
  or public.has_unit_permission(unit_id, 'manage_stock')
);

create policy stock_movements_insert_stock
on public.stock_movements for insert to authenticated
with check (public.has_unit_permission(unit_id, 'manage_stock'));

-- Sem policies de update/delete: movimentação é imutável também por trigger.

-- ---------------------------------------------------------------------------
-- Pacotes
-- ---------------------------------------------------------------------------

create policy package_templates_select_member
on public.package_templates for select to authenticated
using (public.is_unit_member(unit_id));

create policy package_templates_write
on public.package_templates for insert to authenticated
with check (
  public.can_operate_unit(unit_id)
  or public.has_unit_permission(unit_id, 'manage_catalog')
);

create policy package_templates_update
on public.package_templates for update to authenticated
using (
  public.can_operate_unit(unit_id)
  or public.has_unit_permission(unit_id, 'manage_catalog')
)
with check (
  public.can_operate_unit(unit_id)
  or public.has_unit_permission(unit_id, 'manage_catalog')
);

create policy package_templates_delete_admin
on public.package_templates for delete to authenticated
using (public.is_unit_admin(unit_id));

create policy package_template_items_select_member
on public.package_template_items for select to authenticated
using (public.is_unit_member(unit_id));

create policy package_template_items_write
on public.package_template_items for insert to authenticated
with check (
  public.can_operate_unit(unit_id)
  or public.has_unit_permission(unit_id, 'manage_catalog')
);

create policy package_template_items_update
on public.package_template_items for update to authenticated
using (
  public.can_operate_unit(unit_id)
  or public.has_unit_permission(unit_id, 'manage_catalog')
)
with check (
  public.can_operate_unit(unit_id)
  or public.has_unit_permission(unit_id, 'manage_catalog')
);

create policy package_template_items_delete
on public.package_template_items for delete to authenticated
using (
  public.can_operate_unit(unit_id)
  or public.has_unit_permission(unit_id, 'manage_catalog')
);

create policy client_packages_select
on public.client_packages for select to authenticated
using (
  public.can_operate_unit(unit_id)
  or public.professional_can_see_client(unit_id, client_id)
);

create policy client_packages_write_operate
on public.client_packages for insert to authenticated
with check (public.can_operate_unit(unit_id));

create policy client_packages_update_operate
on public.client_packages for update to authenticated
using (public.can_operate_unit(unit_id))
with check (public.can_operate_unit(unit_id));

create policy client_packages_delete_admin
on public.client_packages for delete to authenticated
using (public.is_unit_admin(unit_id));

create policy client_package_balances_select
on public.client_package_balances for select to authenticated
using (
  public.can_operate_unit(unit_id)
  or exists (
    select 1
    from public.client_packages cp
    where cp.id = client_package_balances.client_package_id
      and cp.unit_id = client_package_balances.unit_id
      and public.professional_can_see_client(cp.unit_id, cp.client_id)
  )
);

create policy client_package_balances_write_operate
on public.client_package_balances for insert to authenticated
with check (public.can_operate_unit(unit_id));

create policy client_package_balances_update_operate
on public.client_package_balances for update to authenticated
using (public.can_operate_unit(unit_id))
with check (public.can_operate_unit(unit_id));

create policy client_package_balances_delete_admin
on public.client_package_balances for delete to authenticated
using (public.is_unit_admin(unit_id));

create policy package_credit_uses_select
on public.package_credit_uses for select to authenticated
using (
  public.can_operate_unit(unit_id)
  or exists (
    select 1
    from public.sale_items i
    where i.id = package_credit_uses.sale_item_id
      and i.unit_id = package_credit_uses.unit_id
      and public.is_own_professional(i.unit_id, i.professional_id)
  )
);

create policy package_credit_uses_write_operate
on public.package_credit_uses for insert to authenticated
with check (public.can_operate_unit(unit_id));

create policy package_credit_uses_update_operate
on public.package_credit_uses for update to authenticated
using (public.can_operate_unit(unit_id))
with check (public.can_operate_unit(unit_id));

create policy package_credit_uses_delete_admin
on public.package_credit_uses for delete to authenticated
using (public.is_unit_admin(unit_id));

-- ---------------------------------------------------------------------------
-- Agenda e solicitações online
-- ---------------------------------------------------------------------------

create policy appointments_select
on public.appointments for select to authenticated
using (
  public.can_operate_unit(unit_id)
  or public.is_own_professional(unit_id, professional_id)
);

create policy appointments_insert
on public.appointments for insert to authenticated
with check (
  public.can_operate_unit(unit_id)
  or public.is_own_professional(unit_id, professional_id)
);

create policy appointments_update
on public.appointments for update to authenticated
using (
  public.can_operate_unit(unit_id)
  or public.is_own_professional(unit_id, professional_id)
)
with check (
  public.can_operate_unit(unit_id)
  or public.is_own_professional(unit_id, professional_id)
);

create policy appointments_delete_admin
on public.appointments for delete to authenticated
using (public.is_unit_admin(unit_id));

create policy appointment_items_select
on public.appointment_items for select to authenticated
using (
  public.can_operate_unit(unit_id)
  or public.is_own_professional(unit_id, professional_id)
);

create policy appointment_items_insert
on public.appointment_items for insert to authenticated
with check (
  public.can_operate_unit(unit_id)
  or public.is_own_professional(unit_id, professional_id)
);

create policy appointment_items_update
on public.appointment_items for update to authenticated
using (
  public.can_operate_unit(unit_id)
  or public.is_own_professional(unit_id, professional_id)
)
with check (
  public.can_operate_unit(unit_id)
  or public.is_own_professional(unit_id, professional_id)
);

create policy appointment_items_delete_operate
on public.appointment_items for delete to authenticated
using (public.can_operate_unit(unit_id));

create policy online_booking_requests_insert_public
on public.online_booking_requests for insert to anon
with check (
  status = 'pending'
  and appointment_id is null
  and reviewed_at is null
  and reviewed_by is null
  and desired_starts_at > now() - interval '1 day'
  and public.online_booking_enabled(unit_id)
);

create policy online_booking_requests_select
on public.online_booking_requests for select to authenticated
using (
  public.can_operate_unit(unit_id)
  or public.is_own_professional(unit_id, professional_id)
);

create policy online_booking_requests_insert_operate
on public.online_booking_requests for insert to authenticated
with check (public.can_operate_unit(unit_id));

create policy online_booking_requests_update_operate
on public.online_booking_requests for update to authenticated
using (public.can_operate_unit(unit_id))
with check (public.can_operate_unit(unit_id));

create policy online_booking_requests_delete_admin
on public.online_booking_requests for delete to authenticated
using (public.is_unit_admin(unit_id));

-- ---------------------------------------------------------------------------
-- Vendas/comandas, itens e pagamentos
-- Profissional enxerga a comanda somente se tiver item próprio; pagamentos
-- ficam com recepção/admin ou permissão financeira explícita.
-- ---------------------------------------------------------------------------

create policy sales_select
on public.sales for select to authenticated
using (
  public.can_operate_unit(unit_id)
  or public.can_view_financials(unit_id)
  or exists (
    select 1
    from public.sale_items i
    where i.sale_id = sales.id
      and i.unit_id = sales.unit_id
      and public.is_own_professional(i.unit_id, i.professional_id)
  )
);

create policy sales_insert_operate
on public.sales for insert to authenticated
with check (public.can_operate_unit(unit_id));

create policy sales_update_operate
on public.sales for update to authenticated
using (public.can_operate_unit(unit_id))
with check (public.can_operate_unit(unit_id));

create policy sales_delete_admin
on public.sales for delete to authenticated
using (public.is_unit_admin(unit_id));

create policy sale_items_select
on public.sale_items for select to authenticated
using (
  public.can_operate_unit(unit_id)
  or public.can_view_financials(unit_id)
  or public.is_own_professional(unit_id, professional_id)
);

create policy sale_items_insert_operate
on public.sale_items for insert to authenticated
with check (public.can_operate_unit(unit_id));

create policy sale_items_update_operate
on public.sale_items for update to authenticated
using (public.can_operate_unit(unit_id))
with check (public.can_operate_unit(unit_id));

create policy sale_items_delete_open_or_admin
on public.sale_items for delete to authenticated
using (
  public.is_unit_admin(unit_id)
  or (
    public.can_operate_unit(unit_id)
    and exists (
      select 1
      from public.sales s
      where s.id = sale_items.sale_id
        and s.unit_id = sale_items.unit_id
        and s.status = 'open'
    )
  )
);

create policy sale_payments_select
on public.sale_payments for select to authenticated
using (
  public.can_operate_unit(unit_id)
  or public.can_view_financials(unit_id)
);

create policy sale_payments_insert_operate
on public.sale_payments for insert to authenticated
with check (
  public.can_operate_unit(unit_id)
  or public.can_manage_financials(unit_id)
);

create policy sale_payments_update
on public.sale_payments for update to authenticated
using (
  public.can_operate_unit(unit_id)
  or public.can_manage_financials(unit_id)
)
with check (
  public.can_operate_unit(unit_id)
  or public.can_manage_financials(unit_id)
);

create policy sale_payments_delete_admin
on public.sale_payments for delete to authenticated
using (public.is_unit_admin(unit_id));

-- ---------------------------------------------------------------------------
-- Financeiro e comissões
-- ---------------------------------------------------------------------------

create policy payment_methods_select_member
on public.payment_methods for select to authenticated
using (public.is_unit_member(unit_id));

create policy payment_methods_write_financial
on public.payment_methods for insert to authenticated
with check (public.can_manage_financials(unit_id));

create policy payment_methods_update_financial
on public.payment_methods for update to authenticated
using (public.can_manage_financials(unit_id))
with check (public.can_manage_financials(unit_id));

create policy payment_methods_delete_admin
on public.payment_methods for delete to authenticated
using (public.is_unit_admin(unit_id));

create policy financial_accounts_select
on public.financial_accounts for select to authenticated
using (public.can_view_financials(unit_id));

create policy financial_accounts_write
on public.financial_accounts for insert to authenticated
with check (public.can_manage_financials(unit_id));

create policy financial_accounts_update
on public.financial_accounts for update to authenticated
using (public.can_manage_financials(unit_id))
with check (public.can_manage_financials(unit_id));

create policy financial_accounts_delete_admin
on public.financial_accounts for delete to authenticated
using (public.is_unit_admin(unit_id));

create policy financial_categories_select
on public.financial_categories for select to authenticated
using (public.can_view_financials(unit_id));

create policy financial_categories_write
on public.financial_categories for insert to authenticated
with check (public.can_manage_financials(unit_id));

create policy financial_categories_update
on public.financial_categories for update to authenticated
using (public.can_manage_financials(unit_id))
with check (public.can_manage_financials(unit_id));

create policy financial_categories_delete_admin
on public.financial_categories for delete to authenticated
using (public.is_unit_admin(unit_id));

create policy financial_entries_select
on public.financial_entries for select to authenticated
using (public.can_view_financials(unit_id));

create policy financial_entries_write
on public.financial_entries for insert to authenticated
with check (public.can_manage_financials(unit_id));

create policy financial_entries_update
on public.financial_entries for update to authenticated
using (public.can_manage_financials(unit_id))
with check (public.can_manage_financials(unit_id));

create policy financial_entries_delete_admin
on public.financial_entries for delete to authenticated
using (public.is_unit_admin(unit_id));

create policy commission_payouts_select
on public.commission_payouts for select to authenticated
using (
  public.can_view_financials(unit_id)
  or public.is_own_professional(unit_id, professional_id)
);

create policy commission_payouts_write
on public.commission_payouts for insert to authenticated
with check (public.can_manage_financials(unit_id));

create policy commission_payouts_update
on public.commission_payouts for update to authenticated
using (public.can_manage_financials(unit_id))
with check (public.can_manage_financials(unit_id));

create policy commission_payouts_delete_admin
on public.commission_payouts for delete to authenticated
using (public.is_unit_admin(unit_id));

create policy commission_ledger_select
on public.commission_ledger for select to authenticated
using (
  public.can_view_financials(unit_id)
  or public.is_own_professional(unit_id, professional_id)
);

create policy commission_ledger_write
on public.commission_ledger for insert to authenticated
with check (public.can_manage_financials(unit_id));

create policy commission_ledger_update
on public.commission_ledger for update to authenticated
using (public.can_manage_financials(unit_id))
with check (public.can_manage_financials(unit_id));

create policy commission_ledger_delete_admin
on public.commission_ledger for delete to authenticated
using (public.is_unit_admin(unit_id));

-- ---------------------------------------------------------------------------
-- Marketing, configurações, auditoria e importação
-- ---------------------------------------------------------------------------

create policy marketing_templates_select_member
on public.marketing_templates for select to authenticated
using (public.is_unit_member(unit_id));

create policy marketing_templates_write
on public.marketing_templates for insert to authenticated
with check (
  public.can_operate_unit(unit_id)
  or public.has_unit_permission(unit_id, 'manage_marketing')
);

create policy marketing_templates_update
on public.marketing_templates for update to authenticated
using (
  public.can_operate_unit(unit_id)
  or public.has_unit_permission(unit_id, 'manage_marketing')
)
with check (
  public.can_operate_unit(unit_id)
  or public.has_unit_permission(unit_id, 'manage_marketing')
);

create policy marketing_templates_delete_admin
on public.marketing_templates for delete to authenticated
using (public.is_unit_admin(unit_id));

create policy marketing_campaigns_select
on public.marketing_campaigns for select to authenticated
using (
  public.can_operate_unit(unit_id)
  or public.has_unit_permission(unit_id, 'manage_marketing')
);

create policy marketing_campaigns_write
on public.marketing_campaigns for insert to authenticated
with check (
  public.can_operate_unit(unit_id)
  or public.has_unit_permission(unit_id, 'manage_marketing')
);

create policy marketing_campaigns_update
on public.marketing_campaigns for update to authenticated
using (
  public.can_operate_unit(unit_id)
  or public.has_unit_permission(unit_id, 'manage_marketing')
)
with check (
  public.can_operate_unit(unit_id)
  or public.has_unit_permission(unit_id, 'manage_marketing')
);

create policy marketing_campaigns_delete_admin
on public.marketing_campaigns for delete to authenticated
using (public.is_unit_admin(unit_id));

create policy marketing_messages_select
on public.marketing_messages for select to authenticated
using (
  public.can_operate_unit(unit_id)
  or public.has_unit_permission(unit_id, 'manage_marketing')
  or exists (
    select 1
    from public.appointments a
    where a.id = marketing_messages.appointment_id
      and a.unit_id = marketing_messages.unit_id
      and public.is_own_professional(a.unit_id, a.professional_id)
  )
);

create policy marketing_messages_write
on public.marketing_messages for insert to authenticated
with check (
  public.can_operate_unit(unit_id)
  or public.has_unit_permission(unit_id, 'manage_marketing')
);

create policy marketing_messages_update
on public.marketing_messages for update to authenticated
using (
  public.can_operate_unit(unit_id)
  or public.has_unit_permission(unit_id, 'manage_marketing')
)
with check (
  public.can_operate_unit(unit_id)
  or public.has_unit_permission(unit_id, 'manage_marketing')
);

create policy marketing_messages_delete_admin
on public.marketing_messages for delete to authenticated
using (public.is_unit_admin(unit_id));

create policy unit_settings_select_member
on public.unit_settings for select to authenticated
using (public.is_unit_member(unit_id));

create policy unit_settings_insert_admin
on public.unit_settings for insert to authenticated
with check (public.is_unit_admin(unit_id));

create policy unit_settings_update_admin
on public.unit_settings for update to authenticated
using (public.is_unit_admin(unit_id))
with check (public.is_unit_admin(unit_id));

create policy unit_settings_delete_admin
on public.unit_settings for delete to authenticated
using (public.is_unit_admin(unit_id));

create policy audit_logs_select_admin
on public.audit_logs for select to authenticated
using (unit_id is not null and public.is_unit_admin(unit_id));

-- Sem insert/update/delete para authenticated: auditoria nasce por trigger
-- SECURITY DEFINER ou pela service_role do importador.

create policy import_batches_admin
on public.import_batches for all to authenticated
using (public.is_unit_admin(unit_id))
with check (public.is_unit_admin(unit_id));

create policy import_records_admin
on public.import_records for all to authenticated
using (public.is_unit_admin(unit_id))
with check (public.is_unit_admin(unit_id));

commit;
