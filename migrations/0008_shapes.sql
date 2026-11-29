-- SPDX-License-Identifier: AGPL-3.0-only
-- Copyright (C) 2026 Alexander Rensch
-- This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

-- A class's fields are a shape
-- (docs/adr/0021-the-semantic-layer-follows-rdfs-and-owl-and-a-class-has-a-shape.md):
-- the properties and relationship types its nodes should carry, each with
-- whether it is required, how many values it may have and its place in the
-- order. A kind of body may have a shape too
-- (docs/adr/0026-a-node-has-at-most-one-body-named-by-its-kind.md). A shape
-- reports what a node lacks and never refuses a save.
--
-- A shape is one row per field, under its target: a class, or a kind of body.
-- What a class or a kind of body offered before becomes its shape: the
-- properties of the vocabulary it named for its fields, in the order they
-- were offered (by name), none required, none limited.
--
-- src/lib/platform/shapesMigration.int.test.ts holds the conversion.

create table shape_fields (
  id uuid primary key default gen_random_uuid(),
  class_id uuid,
  body text,
  property_name text,
  relationship_type text,
  required boolean not null default false,
  max_count integer,
  position integer not null,
  constraint shape_fields_class_fkey foreign key (class_id) references node_classes (id) on delete cascade,
  constraint shape_fields_property_fkey foreign key (property_name) references property_definitions (name) on delete cascade,
  constraint shape_fields_relationship_type_fkey foreign key (relationship_type) references relationship_types (slug) on delete cascade,
  constraint shape_fields_body_check check (body is null or body in ('page', 'document', 'collection')),
  constraint shape_fields_target_check check ((class_id is null) <> (body is null)),
  constraint shape_fields_term_check check ((property_name is null) <> (relationship_type is null)),
  constraint shape_fields_max_count_check check (max_count is null or max_count >= 1)
);

-- A target names a term once.
create unique index shape_fields_target_term_idx on shape_fields
  (coalesce(class_id::text, body), coalesce(property_name, ''), coalesce(relationship_type, ''));
create index shape_fields_class_idx on shape_fields (class_id) where class_id is not null;

insert into shape_fields (class_id, property_name, position)
select c.id, d.name, (row_number() over (partition by c.id order by d.name) - 1)::int
from node_classes c
join property_definitions d on d.vocabulary = c.fields_vocabulary
where c.fields_vocabulary is not null;

insert into shape_fields (body, property_name, position)
select b.body, d.name, (row_number() over (partition by b.body order by b.position, d.name) - 1)::int
from body_field_vocabularies b
join property_definitions d on d.vocabulary = b.vocabulary;

alter table node_classes drop constraint node_classes_fields_vocabulary_fkey;
alter table node_classes drop column fields_vocabulary;
drop table body_field_vocabularies;
