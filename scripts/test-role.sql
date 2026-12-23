-- SPDX-License-Identifier: AGPL-3.0-only
-- Copyright (C) 2026 Alexander Rensch
-- This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

-- The role the tests connect as, in the stack's Postgres under the development
-- layer (docker-compose.dev.yml): `user` with the password `password`, as the
-- tests' default DATABASE_URL names it (docs/guides/testing.md, "The test
-- databases"). The tests use only the databases they make, named after
-- `owlgraph_test`, beside the stack's own, which the dev server and the stack
-- reach as the stack's superuser (POSTGRES_USER). It is a superuser, as CI's
-- role is: the tests make and drop databases and roles, and act as other
-- roles. Postgres runs this when the layer first makes the volume; on a volume
-- made before, run it once by hand (CONTRIBUTING.md, "Before you start"). Safe
-- to run again.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'user') then
    create role "user" with login superuser password 'password';
  end if;
end
$$;
