create extension if not exists pgcrypto;

create table if not exists public.profiles (
    user_id uuid primary key references auth.users (id) on delete cascade,
    liquidity_buffer_target numeric not null default 10000
        check (liquidity_buffer_target >= 0 and liquidity_buffer_target < 'Infinity'::numeric),
    monthly_income_estimate numeric not null default 0
        check (monthly_income_estimate >= 0 and monthly_income_estimate < 'Infinity'::numeric),
    webhook_secret text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table if not exists public.accounts (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users (id) on delete cascade,
    name text not null check (length(btrim(name)) > 0),
    account_type text not null default 'savings',
    balance numeric not null default 0
        check (balance > '-Infinity'::numeric and balance < 'Infinity'::numeric),
    currency text not null default 'INR' check (currency = 'INR'),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint accounts_id_user_id_key unique (id, user_id)
);

create table if not exists public.transactions (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users (id) on delete cascade,
    account_id uuid,
    description text not null check (length(btrim(description)) > 0),
    merchant_name text,
    amount numeric not null
        check (amount > '-Infinity'::numeric and amount < 'Infinity'::numeric),
    category text not null check (length(btrim(category)) > 0),
    txn_timestamp timestamptz not null default now(),
    transaction_type text check (transaction_type in ('income', 'expense', 'transfer')),
    payment_method text,
    source text not null default 'manual'
        check (source in ('manual', 'csv', 'image', 'pdf', 'sms', 'upi', 'bank')),
    metadata jsonb not null default '{}'::jsonb
        check (jsonb_typeof(metadata) = 'object'),
    created_at timestamptz not null default now(),
    constraint transactions_account_owner
        foreign key (account_id, user_id)
        references public.accounts (id, user_id)
        on delete set null (account_id)
);

create table if not exists public.merchant_rules (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users (id) on delete cascade,
    merchant_name text not null check (length(btrim(merchant_name)) > 0),
    category text not null check (length(btrim(category)) > 0),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (user_id, merchant_name)
);

create table if not exists public.subscriptions (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users (id) on delete cascade,
    merchant_name text not null,
    avg_amount numeric not null
        check (avg_amount >= 0 and avg_amount < 'Infinity'::numeric),
    frequency text not null check (frequency in ('weekly', 'monthly', 'quarterly', 'annual')),
    next_expected_at timestamptz,
    last_transaction_at timestamptz,
    currency text not null default 'INR' check (currency = 'INR'),
    created_at timestamptz not null default now(),
    unique (user_id, merchant_name)
);

create index if not exists transactions_user_timestamp_idx
    on public.transactions (user_id, txn_timestamp desc);

create index if not exists transactions_user_category_idx
    on public.transactions (user_id, category);

create index if not exists transactions_user_merchant_idx
    on public.transactions (user_id, lower(merchant_name));

create index if not exists subscriptions_user_amount_idx
    on public.subscriptions (user_id, avg_amount desc);

alter table public.profiles enable row level security;
alter table public.accounts enable row level security;
alter table public.transactions enable row level security;
alter table public.merchant_rules enable row level security;
alter table public.subscriptions enable row level security;

drop policy if exists profiles_own_rows on public.profiles;
create policy profiles_own_rows on public.profiles
    for all using (auth.uid() = user_id)
    with check (auth.uid() = user_id);

drop policy if exists accounts_own_rows on public.accounts;
create policy accounts_own_rows on public.accounts
    for all using (auth.uid() = user_id)
    with check (auth.uid() = user_id);

drop policy if exists transactions_own_rows on public.transactions;
create policy transactions_own_rows on public.transactions
    for all using (auth.uid() = user_id)
    with check (auth.uid() = user_id);

drop policy if exists merchant_rules_own_rows on public.merchant_rules;
create policy merchant_rules_own_rows on public.merchant_rules
    for all using (auth.uid() = user_id)
    with check (auth.uid() = user_id);

drop policy if exists subscriptions_own_rows on public.subscriptions;
create policy subscriptions_own_rows on public.subscriptions
    for all using (auth.uid() = user_id)
    with check (auth.uid() = user_id);

grant select, insert, update, delete on public.profiles to authenticated;
grant select, insert, update, delete on public.accounts to authenticated;
grant select, insert, update, delete on public.transactions to authenticated;
grant select, insert, update, delete on public.merchant_rules to authenticated;
grant select, insert, update, delete on public.subscriptions to authenticated;
