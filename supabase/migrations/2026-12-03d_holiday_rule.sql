-- Shop holidays by rule, so nobody has to type them in each year.
--
-- Every year: New Year's Day, Good Friday, Memorial Day, Independence Day, Labor Day,
-- Thanksgiving and the day after, Christmas Day.
-- A fixed-date holiday that falls on a Saturday is observed on the Friday before; on a
-- Sunday, the Monday after. (New Year's Day 2028 is a Saturday, so it is observed on
-- Fri Dec 31, 2027.)
--
-- The rule writes its days into public.holidays marked source = 'rule', so everything
-- that already reads that table (is_workday, the email function, the site) keeps working
-- unchanged. One-off days (e.g. Christmas Eve) are still added by hand on Admin > Holidays
-- and stay source = 'manual'. A monthly job keeps the current year and the next two filled in.

alter table public.holidays add column if not exists source text not null default 'manual'
  check (source in ('manual', 'rule'));

-- Easter Sunday (Gregorian calendar, anonymous algorithm).
create or replace function public.easter_sunday(y int) returns date
language plpgsql immutable as $$
declare a int; b int; c int; d int; e int; f int; g int; h int; i int; k int; l int; m int; mo int; dy int;
begin
  a := y % 19; b := y / 100; c := y % 100; d := b / 4; e := b % 4;
  f := (b + 8) / 25; g := (b - f + 1) / 3; h := (19 * a + b - d - g + 15) % 30;
  i := c / 4; k := c % 4; l := (32 + 2 * e + 2 * i - h - k) % 7;
  m := (a + 11 * h + 22 * l) / 451;
  mo := (h + l - 7 * m + 114) / 31; dy := ((h + l - 7 * m + 114) % 31) + 1;
  return make_date(y, mo, dy);
end $$;

-- The shop's rule holidays for one year, as observed days off.
create or replace function public.rule_holidays(y int)
returns table (day date, name text)
language sql immutable as $$
  with nth as (
    select
      -- n-th weekday of a month: isodow 1 = Monday ... 7 = Sunday
      (make_date(y, 5, 31) - ((extract(isodow from make_date(y, 5, 31))::int - 1 + 7) % 7)) as memorial,
      (make_date(y, 9, 1) + ((1 - extract(isodow from make_date(y, 9, 1))::int + 7) % 7)) as labor,
      (make_date(y, 11, 1) + ((4 - extract(isodow from make_date(y, 11, 1))::int + 7) % 7) + 21) as thanks
  ), fixed(d, nm) as (
    values (make_date(y, 1, 1), 'New Year''s Day'),
           (make_date(y, 7, 4), 'Independence Day'),
           (make_date(y, 12, 25), 'Christmas Day'),
           (make_date(y + 1, 1, 1), 'New Year''s Day')  -- only kept when observed back in this year
  ), observed as (
    select case extract(isodow from d)::int when 6 then d - 1 when 7 then d + 1 else d end as day,
           nm || case when extract(isodow from d)::int in (6, 7) then ' (observed)' else '' end as name
    from fixed
  )
  select day, name from observed where extract(year from day)::int = y
  union all select public.easter_sunday(y) - 2, 'Good Friday'
  union all select memorial, 'Memorial Day' from nth
  union all select labor, 'Labor Day' from nth
  union all select thanks, 'Thanksgiving' from nth
  union all select thanks + 1, 'Day after Thanksgiving' from nth
$$;

-- Write the rule holidays for a range of years into public.holidays.
-- A hand-entered day on the same date becomes a rule day (same day off, rule's name).
create or replace function public.fill_rule_holidays(p_from int, p_to int) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  insert into public.holidays (day, name, source)
  select r.day, r.name, 'rule' from generate_series(p_from, p_to) y, lateral public.rule_holidays(y) r
  on conflict (day) do update set name = excluded.name, source = 'rule';
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.fill_rule_holidays(int, int) from public, anon, authenticated;

select public.fill_rule_holidays(2026, 2028);

-- Keep this year and the next two filled in (runs on the 1st of each month).
select cron.schedule('fill-rule-holidays', '17 3 1 * *',
  $$select public.fill_rule_holidays(extract(year from now())::int, extract(year from now())::int + 2)$$);
