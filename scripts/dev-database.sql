-- SPDX-License-Identifier: AGPL-3.0-only
-- Copyright (C) 2026 Alexander Rensch
-- This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

-- The role the development layer (docker-compose.dev.yml) needs in the stack's
-- database, beside the stack's own superuser (POSTGRES_USER). Postgres runs it
-- when the layer first makes the volume; on a volume made before, run it once
-- by hand (CONTRIBUTING.md, "Before you start"). Safe to run again.
--
-- The dev server, the host-side scripts and the tests connect as `user` with
-- the password `password` (DATABASE_URL, docs/guides/testing.md, "The test
-- databases"); the tests make and drop databases and roles, so it is a
-- superuser. The stack's migrate refuses that password for its own
-- superuser, which is why the stack's is another role.
--
-- The stack's superuser then acts as `user` in every session it opens: its
-- migrate, and the backup and restore scripts, which run as it, make what
-- `user` would. So everything either role makes is `user`'s, and the default
-- privileges the baseline gives the app's role (migrations/0001_baseline.sql)
-- cover all of it, whichever role migrated or restored.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'user') then
    create role "user" with login superuser password 'password';
  end if;
  if session_user <> 'user' then
    execute format('alter role %I set role = %L', session_user, 'user');
  end if;
end
$$;
