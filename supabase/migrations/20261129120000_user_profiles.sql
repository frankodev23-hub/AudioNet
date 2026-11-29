create table public.audionet_user_profiles (
    user_id uuid primary key references auth.users (id) on delete cascade,
    full_name text not null check (char_length(full_name) between 1 and 100),
    phone text not null default '' check (char_length(phone) <= 40),
    address text not null default '' check (char_length(address) <= 300),
    avatar text not null default '' check (char_length(avatar) <= 174787)
);

alter table public.audionet_user_profiles enable row level security;
revoke all on public.audionet_user_profiles from public, anon, authenticated;
grant select, insert, update on public.audionet_user_profiles to service_role;
