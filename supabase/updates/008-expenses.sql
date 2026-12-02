-- Programme spending (mats, van hire, food, hadiya...), shown on the coach Admin page.
-- Coaches only.
create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  session_date date,               -- null = general, not tied to one session
  category text not null default 'Other',
  description text not null,
  amount_pence integer not null check (amount_pence > 0),
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.expenses enable row level security;
drop policy if exists "coach expenses" on public.expenses;
create policy "coach expenses" on public.expenses for all using (is_coach()) with check (is_coach());

-- money in from anywhere other than tickets (e.g. the AHY subsidy) lives here too
alter table public.expenses add column if not exists kind text not null default 'expense' check (kind in ('expense', 'income'));
