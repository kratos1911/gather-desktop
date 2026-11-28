begin;

-- Supabase writes an email identity during signup and can copy its metadata
-- back to the Auth profile. The eligibility record is the only result Gather needs.
create function gather_private.strip_trial_profile_birth_date() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if exists (select 1 from gather_private.trial_eligibility where owner_id=new.id) then
    new.raw_user_meta_data := new.raw_user_meta_data - 'date_of_birth';
  end if;
  return new;
end $$;

create function gather_private.strip_trial_identity_birth_date() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if exists (select 1 from gather_private.trial_eligibility where owner_id=new.user_id) then
    new.identity_data := new.identity_data - 'date_of_birth';
  end if;
  return new;
end $$;

revoke all on function gather_private.strip_trial_profile_birth_date(),
  gather_private.strip_trial_identity_birth_date() from public,anon,authenticated;

create trigger gather_trial_profile_minimization
  before update of raw_user_meta_data on auth.users
  for each row when (new.raw_user_meta_data ? 'date_of_birth')
  execute function gather_private.strip_trial_profile_birth_date();

create trigger gather_trial_identity_minimization
  before insert or update of identity_data on auth.identities
  for each row when (new.identity_data ? 'date_of_birth')
  execute function gather_private.strip_trial_identity_birth_date();

update auth.users u set raw_user_meta_data=u.raw_user_meta_data-'date_of_birth'
  where u.raw_user_meta_data ? 'date_of_birth'
    and exists (select 1 from gather_private.trial_eligibility where owner_id=u.id);
update auth.identities i set identity_data=i.identity_data-'date_of_birth'
  where i.identity_data ? 'date_of_birth'
    and exists (select 1 from gather_private.trial_eligibility where owner_id=i.user_id);

commit;
