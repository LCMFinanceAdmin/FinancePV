-- Favourites: a saved starting point for a voucher, belonging to one person.
--
-- The table already existed. It has the right columns -- payee and bank, where
-- the money is booked, what it is for -- and it has never been referenced by a
-- line of this application, carried no rows, and appears in no migration. It
-- is scaffolding from an earlier generation of the app.
--
-- IT WAS ALSO UNPROTECTED, in the narrow sense that matters: row-level
-- security off and no policies. Nothing was exposed, because `anon` and
-- `authenticated` hold no privilege on it at all -- only the service role
-- could reach it, and the service role bypasses RLS anyway. So this is not a
-- leak being closed; it is a table being made safe to hand to the browser,
-- which is what the next commit does.
--
-- `payees`, beside it, is in the same state and is left alone. It holds ten
-- rows of names and bank accounts and looks like a shared payee book rather
-- than anybody's favourites; adopting it would be guessing at what somebody
-- meant two generations of the app ago. It stays unreachable until somebody
-- says what it is for.

-- The client has to be able to insert without inventing an id.
alter table favourites alter column id set default gen_random_uuid()::text;

-- An owner is the whole of what makes a favourite somebody's. A blank one
-- belongs to nobody and would be invisible under every policy below, so it
-- is refused at the column rather than left to produce a row that no longer
-- has a reader.
alter table favourites alter column owner_email drop default;
update favourites set owner_email = null where owner_email = '';
alter table favourites alter column owner_email set not null;

create index if not exists favourites_owner_idx on favourites (lower(owner_email), name);

alter table favourites enable row level security;

-- Each person sees their own and nobody else's. `my_email_addresses()` is the
-- same function the task list's policies use: it answers with every address
-- the signed-in account holds, so somebody with a second address does not
-- lose their favourites by signing in under it.
drop policy if exists favourites_read   on favourites;
drop policy if exists favourites_insert on favourites;
drop policy if exists favourites_update on favourites;
drop policy if exists favourites_delete on favourites;

create policy favourites_read on favourites for select
  using (lower(owner_email) in (select unnest(my_email_addresses())));

create policy favourites_insert on favourites for insert
  with check (lower(owner_email) in (select unnest(my_email_addresses())));

create policy favourites_update on favourites for update
  using (lower(owner_email) in (select unnest(my_email_addresses())))
  with check (lower(owner_email) in (select unnest(my_email_addresses())));

create policy favourites_delete on favourites for delete
  using (lower(owner_email) in (select unnest(my_email_addresses())));

grant select, insert, update, delete on favourites to authenticated;
