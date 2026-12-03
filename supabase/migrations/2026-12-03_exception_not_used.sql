-- "Machine not used" review action: clears a missed check with no note.
-- Every other action still needs a note. Run once in Supabase (SQL Editor).
alter table public.exception_reviews drop constraint if exists exception_reviews_action_check;
alter table public.exception_reviews add constraint exception_reviews_action_check
  check (action in ('not_used','acknowledged','made_up','corrective_action'));
alter table public.exception_reviews alter column note set default '';
alter table public.exception_reviews drop constraint if exists exception_reviews_note_check;
alter table public.exception_reviews add constraint exception_reviews_note_check
  check (action = 'not_used' or length(trim(note)) > 0);
alter table public.exception_reviews drop constraint if exists exception_reviews_not_used_missed;
alter table public.exception_reviews add constraint exception_reviews_not_used_missed
  check (action <> 'not_used' or exception_key like 'missed:%');
