-- Applied 11 Dec 2026 (Supabase migrations monthly_detail_report, monthly_report_parts, monthly_report_read_grants).
-- Monthly detail report (PDF): settings on Admin › Email and the scheduler job.
alter table public.email_settings
  add column if not exists monthly_enabled boolean not null default false,
  add column if not exists monthly_to1 text not null default '',
  add column if not exists monthly_to2 text not null default '',
  add column if not exists monthly_hour int not null default 6 check (monthly_hour between 0 and 23);
update public.email_settings set monthly_to1 = 'HR@fusefab.com', monthly_to2 = 'Office@fusefab.com' where id = 1 and monthly_to1 = '';

-- Calls the monthly-report function with the scheduler secret (same pattern as notify_call).
create or replace function public.monthly_report_call()
returns void language plpgsql security definer set search_path = public as $$
begin
  perform net.http_post(
    url := 'https://zbipuxeqxfkdlopcnnva.supabase.co/functions/v1/monthly-report',
    headers := jsonb_build_object('Content-Type','application/json','x-notify-secret',
      (select decrypted_secret from vault.decrypted_secrets where name = 'notify_cron_secret')),
    body := jsonb_build_object('action', 'run'),
    timeout_milliseconds := 5000);
end $$;
revoke execute on function public.monthly_report_call() from public, anon, authenticated;

-- Every hour at :20 on the 1st and 2nd. The function sends once per month, at or after 6 am New York time,
-- and only when the report is switched on.
select cron.schedule('monthly-detail-report', '20 * 1,2 * *', 'select public.monthly_report_call()');

-- Private storage for the parts while a report is built, and the finished PDFs (reports/<month>/...).
insert into storage.buckets (id, name, public, file_size_limit)
values ('monthly-reports', 'monthly-reports', false, 52428800)
on conflict (id) do nothing;

-- Starts the next step of a report build (one part per server call).
create or replace function public.monthly_report_next(p_body jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform net.http_post(
    url := 'https://zbipuxeqxfkdlopcnnva.supabase.co/functions/v1/monthly-report',
    headers := jsonb_build_object('Content-Type','application/json','x-notify-secret',
      (select decrypted_secret from vault.decrypted_secrets where name = 'notify_cron_secret')),
    body := p_body,
    timeout_milliseconds := 5000);
end $$;
revoke execute on function public.monthly_report_next(jsonb) from public, anon, authenticated;
grant execute on function public.monthly_report_next(jsonb) to service_role;

-- The server function reads these (read only), like it already reads assets, checklists and inspections.
grant select on public.departments, public.missed_checks, public.skips to service_role;
