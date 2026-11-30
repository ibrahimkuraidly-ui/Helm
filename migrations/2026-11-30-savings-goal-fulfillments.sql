-- Savings goal fulfillments
-- Run this once in: Supabase Dashboard → SQL Editor → New Query
-- Safe to re-run (IF NOT EXISTS).
--
-- Adds a fulfillments column on savings_goals so you can log amounts already
-- spent toward a goal (for example, a plane ticket). No new table is created.
-- Progress in the app is: current_amount + sum of fulfillment amounts.

alter table public.savings_goals
  add column if not exists fulfillments jsonb not null default '[]'::jsonb;

comment on column public.savings_goals.fulfillments is
  'Amounts already spent/fulfilled toward the goal. Each item: {id, label, amount, date, subtracted}. Progress = current_amount + sum(amount).';
