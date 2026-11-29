-- SPDX-License-Identifier: AGPL-3.0-only
-- Copyright (C) 2026 Alexander Rensch
-- This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

-- A property and a relationship type may each have a parent of their own kind
-- and a domain, a relationship type also a range and a named inverse
-- (docs/adr/0021-the-semantic-layer-follows-rdfs-and-owl-and-a-class-has-a-shape.md).
-- A domain or a range is declared as a suggestion (the default) or as an
-- inference. What follows from a parent and an inverse is drawn when a query
-- runs; nothing inferred is stored, and no stored statement changes here.
--
-- A term that is a parent, and a class a term names as its domain or range,
-- is kept while it is named. An inverse is a name in its type's vocabulary,
-- unique among the inverses; the app keeps it apart from the vocabulary's
-- properties and relationship types.

alter table property_definitions
  add column parent_name text,
  add column domain_class_id uuid,
  add column domain_infers boolean not null default false,
  add constraint property_definitions_parent_fkey foreign key (parent_name) references property_definitions (name) on delete restrict,
  add constraint property_definitions_domain_class_fkey foreign key (domain_class_id) references node_classes (id) on delete restrict,
  add constraint property_definitions_parent_not_self_check check (parent_name is null or parent_name <> name),
  add constraint property_definitions_domain_infers_check check (not domain_infers or domain_class_id is not null);

alter table relationship_types
  add column parent_slug text,
  add column inverse_name text,
  add column domain_class_id uuid,
  add column domain_infers boolean not null default false,
  add column range_class_id uuid,
  add column range_infers boolean not null default false,
  add constraint relationship_types_parent_fkey foreign key (parent_slug) references relationship_types (slug) on delete restrict,
  add constraint relationship_types_domain_class_fkey foreign key (domain_class_id) references node_classes (id) on delete restrict,
  add constraint relationship_types_range_class_fkey foreign key (range_class_id) references node_classes (id) on delete restrict,
  add constraint relationship_types_inverse_name_key unique (inverse_name),
  add constraint relationship_types_parent_not_self_check check (parent_slug is null or parent_slug <> slug),
  add constraint relationship_types_inverse_not_self_check check (inverse_name is null or inverse_name <> slug),
  add constraint relationship_types_inverse_matches_vocabulary_check check (
    inverse_name is null
    or case when vocabulary = '' then position(':' in inverse_name) = 0
       else starts_with(inverse_name, vocabulary || ':') and length(inverse_name) > length(vocabulary) + 1 end),
  add constraint relationship_types_domain_infers_check check (not domain_infers or domain_class_id is not null),
  add constraint relationship_types_range_infers_check check (not range_infers or range_class_id is not null);

create index property_definitions_parent_idx on property_definitions (parent_name) where parent_name is not null;
create index relationship_types_parent_idx on relationship_types (parent_slug) where parent_slug is not null;
