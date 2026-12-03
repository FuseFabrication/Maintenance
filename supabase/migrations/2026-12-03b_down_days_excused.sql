-- Down machines: no maintenance is due while a machine is Down, and that stays true
-- after it is set back to Running.
--
-- Before: a period was skipped only while the machine was *still* Down, so as soon as
-- it was set back to Running, the hourly record_missed_checks() job saved every check
-- from the down days as "missed".
--
-- Now: a period is never counted as missed if the machine was still Down at the end of
-- the period's due date (the status history in status_changes decides). This works for
-- every interval. When the machine comes back, the normal schedule carries on: the
-- current period is due as usual.
--
-- Missed checks that were already saved are not changed.

create or replace view public.v_missed_computed with (security_invoker = true) as
with win as (
  select (shop_today() - 180) as from_d, shop_today() as today
), active_cl as (
  select c_1.id, c_1.asset_id, c_1.frequency, c_1.title, c_1.created_at, c_1.due_rule,
         a.name as asset_name, a.department, a.status as asset_status
  from checklists c_1 join assets a on a.id = c_1.asset_id
  where c_1.active and a.status <> 'retired'
), down_spans as (
  -- One row per time a machine went Down: from that day until the day of its next status change
  -- (open-ended if it is still Down).
  select d.asset_id,
         shop_date(d.created_at) as down_from,
         (select shop_date(min(n.created_at)) from status_changes n
           where n.asset_id = d.asset_id and n.created_at > d.created_at) as down_to
  from status_changes d
  where d.new_status = 'down'
), periods as (
  select c_1.id as checklist_id, (p_1.p)::date as period_start
  from active_cl c_1, win,
  lateral generate_series(
    (period_start(c_1.frequency, greatest(shop_date(c_1.created_at), win.from_d)))::timestamp with time zone,
    (case when c_1.due_rule is not null and win.today > check_due_date(c_1.frequency, c_1.due_rule, period_start(c_1.frequency, win.today))
          then period_start(c_1.frequency, win.today)
          else period_start(c_1.frequency, win.today) - 1 end)::timestamp with time zone,
    case c_1.frequency
      when 'daily' then '1 day'::interval
      when 'semiweekly' then '1 day'::interval
      when 'weekly' then '7 days'::interval
      when 'monthly' then '1 mon'::interval
      when 'semiannual' then '6 mons'::interval
      when 'quarterly' then '3 mons'::interval
      when 'biweekly' then '14 days'::interval
      when 'triennial' then '3 years'::interval
      else '1 year'::interval
    end) p_1(p)
  where (p_1.p)::date >= shop_date(c_1.created_at)
    and (c_1.frequency <> 'daily' or is_workday((p_1.p)::date))
    and (c_1.frequency <> 'semiweekly' or (p_1.p)::date = period_start('semiweekly', (p_1.p)::date))
    and (c_1.due_rule is null or shop_date(c_1.created_at) <= check_due_date(c_1.frequency, c_1.due_rule, (p_1.p)::date))
)
select ('missed:' || c.id || ':' || p.period_start) as exception_key,
       c.asset_id, c.asset_name, c.department, c.id as checklist_id, c.title, c.frequency, p.period_start,
       (check_due_date(c.frequency, c.due_rule, p.period_start))::timestamp with time zone as occurred_at
from periods p join active_cl c on c.id = p.checklist_id
where not exists (select 1 from inspections i where i.checklist_id = p.checklist_id and i.period_start = p.period_start)
  and not exists (select 1 from skips s where s.checklist_id = p.checklist_id and s.period_start = p.period_start)
  -- Excused: the machine was still Down at the end of the due date.
  and not exists (
    select 1 from down_spans ds
    where ds.asset_id = c.asset_id
      and ds.down_from <= check_due_date(c.frequency, c.due_rule, p.period_start)
      and (ds.down_to is null or ds.down_to > check_due_date(c.frequency, c.due_rule, p.period_start)));
