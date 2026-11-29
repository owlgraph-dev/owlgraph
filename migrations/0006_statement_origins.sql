-- SPDX-License-Identifier: AGPL-3.0-only
-- Copyright (C) 2026 Alexander Rensch
-- This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

-- Every statement records where it comes from
-- (docs/adr/0024-a-statement-records-its-origin.md): a relationship, a
-- property value and a node's stated class each carry an origin — stated
-- directly (no origin node), or by the body of a node: that node, and the
-- plugin its kind of body comes from, none for a kind the core holds itself.
-- The same statement from two origins is two rows, so the uniqueness of each
-- table grows by the origin.
--
-- What is stored maps without loss (docs/features/006-semantic-layer.md,
-- criterion 36): a value from a page's content is its body's, a value set on
-- a node is direct; every edge that starts at a page is its body's; a curated
-- collection's members are direct, a mirrored collection's its plugin's; every
-- class statement is direct, since no body states a class.
-- src/lib/platform/statementOriginsMigration.int.test.ts and the carry-over
-- acceptance test hold the mapping.

-- Relationships.
alter table edges
  add column origin_node_id uuid,
  add column origin_plugin text,
  add constraint edges_origin_node_fkey foreign key (origin_node_id) references nodes (id) on delete cascade,
  add constraint edges_origin_plugin_format_check check (origin_plugin is null or origin_plugin ~ '^[a-z][a-z0-9-]{1,31}$'),
  add constraint edges_origin_plugin_body_check check (origin_plugin is null or origin_node_id is not null);

update edges e set origin_node_id = e.source_id
from pages p where p.id = e.source_id;

update edges e set origin_node_id = e.source_id, origin_plugin = c.plugin
from collections c where c.id = e.source_id and c.plugin is not null and e.relationship_type = 'contains';

drop index edges_source_target_type_idx;
create unique index edges_source_target_type_origin_idx on edges
  (source_id, target_id, coalesce(relationship_type, ''), coalesce(origin_node_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index edges_origin_idx on edges (origin_node_id) where origin_node_id is not null;

-- Property values: the origin takes the place of `source`.
alter table node_properties
  add column origin_node_id uuid,
  add column origin_plugin text,
  add constraint node_properties_origin_node_fkey foreign key (origin_node_id) references nodes (id) on delete cascade,
  add constraint node_properties_origin_plugin_format_check check (origin_plugin is null or origin_plugin ~ '^[a-z][a-z0-9-]{1,31}$'),
  add constraint node_properties_origin_plugin_body_check check (origin_plugin is null or origin_node_id is not null);

update node_properties set origin_node_id = node_id where source = 'inline';

-- A value stated twice from one origin is one statement.
delete from node_properties a using node_properties b
where a.ctid < b.ctid and a.node_id = b.node_id and a.name = b.name and a.value = b.value
  and a.origin_node_id is not distinct from b.origin_node_id;

alter table node_properties drop column source;
create unique index node_properties_node_name_value_origin_idx on node_properties
  (node_id, name, value, coalesce(origin_node_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index node_properties_origin_idx on node_properties (origin_node_id) where origin_node_id is not null;

-- A node's stated classes: every one is direct.
alter table node_class_statements
  add column origin_node_id uuid,
  add column origin_plugin text,
  add constraint node_class_statements_origin_node_fkey foreign key (origin_node_id) references nodes (id) on delete cascade,
  add constraint node_class_statements_origin_plugin_format_check check (origin_plugin is null or origin_plugin ~ '^[a-z][a-z0-9-]{1,31}$'),
  add constraint node_class_statements_origin_plugin_body_check check (origin_plugin is null or origin_node_id is not null);

alter table node_class_statements drop constraint node_class_statements_pkey;
create unique index node_class_statements_node_class_origin_idx on node_class_statements
  (node_id, class_id, coalesce(origin_node_id, '00000000-0000-0000-0000-000000000000'::uuid));
