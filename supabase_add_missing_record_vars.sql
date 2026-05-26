-- Adds any missing records.var1 through records.var104 columns.
-- Safe to run multiple times.

do $$
declare
  i integer;
begin
  for i in 1..104 loop
    execute format('alter table public.records add column if not exists var%s integer', i);
  end loop;
end $$;
