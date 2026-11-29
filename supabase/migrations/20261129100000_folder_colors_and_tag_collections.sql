begin;

alter table public.transcription_folders
  add column if not exists color text not null default '#64748b'
  check (color ~ '^#[0-9A-Fa-f]{6}$');

alter table public.transcription_tags
  add column if not exists legacy_category_id uuid unique;

do $$
declare
  category record;
  migrated_tag_id uuid;
  candidate text;
  suffix integer;
begin
  for category in select id, user_id, name, color from public.transcription_categories loop
    select id into migrated_tag_id
      from public.transcription_tags
      where legacy_category_id = category.id;

    if migrated_tag_id is null then
      candidate := category.name;
      suffix := 0;
      while exists (
        select 1 from public.transcription_tags
        where user_id = category.user_id and lower(name) = lower(candidate)
      ) loop
        suffix := suffix + 1;
        candidate := left(category.name, 60) || ' (cat. ' || suffix || ')';
      end loop;

      insert into public.transcription_tags (user_id, name, color, legacy_category_id)
      values (category.user_id, candidate, coalesce(category.color, '#64748b'), category.id)
      returning id into migrated_tag_id;
    end if;

    insert into public.transcription_tag_links (transcription_id, tag_id)
    select id, migrated_tag_id
      from public.transcriptions
      where user_id = category.user_id and category_id = category.id
    on conflict (transcription_id, tag_id) do nothing;
  end loop;
end $$;

create or replace function public.an_transcription_ids_for_tag(
  p_user_id uuid, p_tag_id uuid, p_limit integer, p_offset integer,
  p_include_deleted boolean default false
)
returns table (transcription_id uuid)
language sql stable set search_path = '' as $$
  select audio.id
  from public.transcription_tag_links as link
  join public.transcription_tags as tag on tag.id = link.tag_id
  join public.transcriptions as audio on audio.id = link.transcription_id
  where tag.id = p_tag_id and tag.user_id = p_user_id and audio.user_id = p_user_id
    and (p_include_deleted or audio.is_deleted = false)
  order by audio.created_at desc, audio.id desc
  limit p_limit offset p_offset;
$$;

revoke all on function public.an_transcription_ids_for_tag(uuid, uuid, integer, integer, boolean) from public, anon, authenticated;
grant execute on function public.an_transcription_ids_for_tag(uuid, uuid, integer, integer, boolean) to service_role;

commit;
