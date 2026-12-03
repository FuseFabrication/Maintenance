-- The email function (service role) reads the "Sent to Maintenance" review it is asked to send.
-- Without this, sending failed with "That review isn't a Sent to Maintenance review of a failed check."
-- Applied directly on 2026-12-03 to fix the first send; this file records it.
grant select on public.exception_reviews to service_role;
