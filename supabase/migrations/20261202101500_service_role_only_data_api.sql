-- The app reaches Postgres only through the service role (server-side, behind
-- Clerk). The "service_role_all_*" policies were created without a role, so they
-- applied to every role, and Supabase's default grants give anon and
-- authenticated full privileges on public tables, including the ones that have
-- no RLS at all. Close the Data API to those roles.

do $$
declare p record;
begin
  for p in
    select schemaname, tablename, policyname
    from pg_policies
    where schemaname = 'public' and policyname like 'service_role_all_%'
  loop
    execute format('alter policy %I on %I.%I to service_role', p.policyname, p.schemaname, p.tablename);
  end loop;
end $$;

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from anon, authenticated;

alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;
