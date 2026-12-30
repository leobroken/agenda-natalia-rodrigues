/* Agenda Natália Rodrigues — configuração pública do Supabase.
 *
 * A chave abaixo é a publishable key do projeto: ela é pública por design
 * (vai no navegador) e quem protege os dados são o login (Supabase Auth)
 * e as políticas RLS do banco. NUNCA coloque aqui a service_role/secret
 * key nem a senha do banco.
 */
window.AGENDA_CONFIG = {
  SUPABASE_URL: 'https://dohthmametzalrjdkurc.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_8e6jfNVTAIsnkblWNPnawA_E9rb0iGS',
  // Unidade exibida na página pública de agendamento (slug em public.units).
  // Vazio = usa a primeira unidade ativa retornada por public_units.
  PUBLIC_UNIT_SLUG: ''
};
