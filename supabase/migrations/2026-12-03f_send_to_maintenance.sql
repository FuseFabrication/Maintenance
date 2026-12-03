-- "Sent to Maintenance": a review action for failed checks. Saving it closes the review and
-- emails the failed items (with any photos attached) to the Maintenance address, which an
-- admin sets on Admin > Email.

alter table public.exception_reviews drop constraint exception_reviews_action_check;
alter table public.exception_reviews add constraint exception_reviews_action_check
  check (action in ('not_used', 'acknowledged', 'made_up', 'corrective_action', 'sent_to_maintenance'));
-- Only failed checks can be sent.
alter table public.exception_reviews add constraint exception_reviews_maint_failed
  check (action <> 'sent_to_maintenance' or exception_key like 'fail:%');

alter table public.email_settings add column if not exists maintenance_email text not null default 'Maintenance@fusefab.com';
