-- Jacket size on the GAP onboarding form.
--
-- The course includes a team jacket, and the pre-arrival form asked for
-- height, weight and boot size but not this, so sizes were being chased by
-- email. Same sizes as the staff onboarding form (0008), so one order sheet
-- covers both.
--
-- A student writes their own row through the form; gap_members_guard (0013)
-- needs no change, as it only protects role, cohort, active and the
-- submission timestamp.

alter table public.gap_members
  add column jacket_size text check (jacket_size in ('XS', 'S', 'M', 'L', 'XL', 'XXL'));

comment on column public.gap_members.jacket_size is
  'Team jacket size from the onboarding form. Null means not given yet.';
