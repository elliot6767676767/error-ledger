-- Error Ledger database setup.
-- Run once in Supabase → SQL Editor → New query → paste → Run.
-- Each user gets one private row holding their progress (profile, pet, streak, mistakes, notes).

create table if not exists public.ledgers (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- Row Level Security: a signed-in user can only see and change their own row.
alter table public.ledgers enable row level security;

drop policy if exists "Read own ledger"   on public.ledgers;
drop policy if exists "Create own ledger" on public.ledgers;
drop policy if exists "Update own ledger" on public.ledgers;
drop policy if exists "Delete own ledger" on public.ledgers;

create policy "Read own ledger"   on public.ledgers for select to authenticated using (auth.uid() = user_id);
create policy "Create own ledger" on public.ledgers for insert to authenticated with check (auth.uid() = user_id);
create policy "Update own ledger" on public.ledgers for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "Delete own ledger" on public.ledgers for delete to authenticated using (auth.uid() = user_id);
