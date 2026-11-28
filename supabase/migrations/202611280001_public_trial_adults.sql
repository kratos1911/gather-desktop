begin;

create or replace function gather_private.validate_trial_signup() returns trigger
language plpgsql security definer set search_path='' as $$
declare policy gather_private.public_trial_policy%rowtype; birth date; today date;
begin
  select * into policy from gather_private.public_trial_policy where singleton for update;
  if not found then raise exception 'trial_configuration_unavailable' using errcode='P0001'; end if;
  if not policy.signup_enabled then
    if coalesce((to_jsonb(new)->'raw_user_meta_data')?'date_of_birth',false) then
      raise exception 'trial_registration_closed' using errcode='P0001'; end if;
    return new;
  end if;
  if (select count(*) from (select owner_id from gather_private.trial_eligibility
      union select owner_id from gather_private.public_trial_members) registered)>=policy.account_limit then
    raise exception 'trial_registration_full' using errcode='P0001'; end if;
  if coalesce(new.raw_user_meta_data->>'date_of_birth','') !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception 'trial_age_required' using errcode='22023'; end if;
  birth:=(new.raw_user_meta_data->>'date_of_birth')::date;
  today:=(clock_timestamp() at time zone 'UTC')::date;
  if birth>today-interval '18 years' then
    raise exception 'trial_age_ineligible' using errcode='22023'; end if;
  new.raw_user_meta_data:=new.raw_user_meta_data-'date_of_birth';
  insert into gather_private.trial_eligibility(owner_id) values(new.id);
  return new;
end $$;

commit;
