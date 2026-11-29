-- SPDX-License-Identifier: AGPL-3.0-only
-- Copyright (C) 2026 Alexander Rensch
-- This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

-- Property groups become vocabularies
-- (docs/adr/0021-the-semantic-layer-follows-rdfs-and-owl-and-a-class-has-a-shape.md):
-- every term — a property, a relationship type, a class — belongs to one
-- vocabulary, a prefix and a namespace IRI, and is named `prefix:name`, or by
-- its bare name in the instance's own vocabulary, whose prefix is empty. A
-- vocabulary's IRI is null until one is set: its namespace is then under the
-- instance's base IRI (docs/adr/0028-a-nodes-iri-is-built-on-its-id.md).
--
-- Every name stored before keeps its meaning
-- (docs/features/006-semantic-layer.md, criterion 35): a group's prefix
-- becomes a vocabulary's, and so does a prefix a stored value uses with no
-- group behind it; today's relationship types and classes are terms of the
-- instance's own vocabulary. A term's full name stays where it is stored.
--
-- The `page` datatype goes (criterion 37): its definitions become text
-- properties, and a query template's parameter declared `page` is declared
-- text, in every page and every stored version.
--
-- src/lib/platform/vocabulariesMigration.int.test.ts and the carry-over
-- acceptance test hold the mapping; the functions below are this file's alone.

create table vocabularies (
  prefix text primary key,
  iri text,
  label jsonb not null default '{}',
  description jsonb not null default '{}',
  created_at timestamptz not null default now(),
  constraint vocabularies_prefix_format_check check (prefix = '' or prefix ~ '^[A-Za-z0-9_-]+$'),
  constraint vocabularies_prefix_reserved_check check (prefix <> 'parameter'),
  constraint vocabularies_iri_format_check check (iri is null or iri ~ '^https?://[^[:space:]#]+[/#]$'),
  constraint vocabularies_iri_key unique (iri),
  constraint vocabularies_label_object_check check (jsonb_typeof(label) = 'object'),
  constraint vocabularies_description_object_check check (jsonb_typeof(description) = 'object')
);

-- The instance's own, then every group, then every prefix a stored value uses
-- with no group behind it.
insert into vocabularies (prefix, label, description) values (
  '',
  '{"en": "Own vocabulary", "de": "Eigenes Vokabular"}',
  '{"en": "The instance''s own terms, named without a prefix.", "de": "Die eigenen Begriffe der Instanz, ohne Präfix benannt."}'
);

insert into vocabularies (prefix, label, description, created_at)
select slug, label, description, created_at from property_groups;

-- The baseline's description of `core` named the groups; one changed since is kept.
update vocabularies
set description = '{"en": "The default prefix for properties.", "de": "Das Standardpräfix für Eigenschaften."}'
where prefix = 'core'
  and description = '{"en": "Default namespace for properties defined before groups existed.", "de": "Standard-Namensraum für Eigenschaften, die vor den Gruppen definiert wurden."}'::jsonb;

insert into vocabularies (prefix)
select distinct split_part(n.name, ':', 1)
from (select name from node_properties union select name from edge_properties) n
where position(':' in n.name) > 1
  and split_part(n.name, ':', 1) ~ '^[A-Za-z0-9_-]+$'
  and split_part(n.name, ':', 1) <> 'parameter'
on conflict (prefix) do nothing;

-- Properties: the group is the vocabulary. A name is its vocabulary's prefix
-- and its own, or bare in the instance's own vocabulary.
alter table property_definitions drop constraint property_definitions_name_matches_group_check;
alter table property_definitions drop constraint property_definitions_group_slug_fkey;
alter table property_definitions rename column group_slug to vocabulary;
alter table property_definitions alter column vocabulary drop default;
alter table property_definitions
  add constraint property_definitions_vocabulary_fkey foreign key (vocabulary) references vocabularies (prefix) on delete restrict,
  add constraint property_definitions_name_matches_vocabulary_check check (
    case when vocabulary = '' then position(':' in name) = 0
    else starts_with(name, vocabulary || ':') and length(name) > length(vocabulary) + 1 end);

-- Relationship types and classes: every one so far is the instance's own.
alter table relationship_types
  add column vocabulary text not null default '',
  add constraint relationship_types_vocabulary_fkey foreign key (vocabulary) references vocabularies (prefix) on delete restrict,
  add constraint relationship_types_slug_matches_vocabulary_check check (
    case when vocabulary = '' then position(':' in slug) = 0
    else starts_with(slug, vocabulary || ':') and length(slug) > length(vocabulary) + 1 end);

alter table node_classes
  add column vocabulary text not null default '',
  add constraint node_classes_vocabulary_fkey foreign key (vocabulary) references vocabularies (prefix) on delete restrict,
  add constraint node_classes_slug_matches_vocabulary_check check (
    case when vocabulary = '' then position(':' in slug) = 0
    else starts_with(slug, vocabulary || ':') and length(slug) > length(vocabulary) + 1 end);

-- The vocabulary whose properties are a class's fields, and a kind of body's,
-- until shapes take their place.
alter table node_classes drop constraint node_classes_property_group_fkey;
alter table node_classes rename column property_group to fields_vocabulary;
alter table node_classes
  add constraint node_classes_fields_vocabulary_fkey foreign key (fields_vocabulary) references vocabularies (prefix) on delete restrict;

alter table body_property_groups drop constraint body_property_groups_group_fkey;
alter table body_property_groups rename to body_field_vocabularies;
alter table body_field_vocabularies rename column property_group to vocabulary;
alter table body_field_vocabularies rename constraint body_property_groups_pkey to body_field_vocabularies_pkey;
alter table body_field_vocabularies rename constraint body_property_groups_body_check to body_field_vocabularies_body_check;
alter table body_field_vocabularies
  add constraint body_field_vocabularies_vocabulary_fkey foreign key (vocabulary) references vocabularies (prefix) on delete restrict;

drop table property_groups;

-- The `page` datatype stored text and is withdrawn: its properties are text.
update property_definitions set datatype = 'text' where datatype = 'page';

-- A node of a stored document; `in_query` once inside a query block, where an
-- HTML block's {{{key:page}}} token declares a parameter. A parameter mark
-- declared `page` is declared text wherever it sits.
create function vocabularies_0007_node(n jsonb, in_query boolean) returns jsonb language plpgsql immutable as $$
declare
  out jsonb := n;
  q boolean := in_query or n->>'type' = 'queryBlock';
begin
  if n is null or jsonb_typeof(n) <> 'object' then
    return n;
  end if;
  if n->>'type' = 'text' and jsonb_typeof(n->'marks') = 'array' then
    out := jsonb_set(out, '{marks}', (
      select coalesce(jsonb_agg(
        case
          when jsonb_typeof(mk) = 'object' and mk->>'type' = 'semanticProperty' and mk->'attrs'->>'paramType' = 'page'
            then jsonb_set(mk, '{attrs,paramType}', '"text"')
          else mk end
        order by i), '[]'::jsonb)
      from jsonb_array_elements(n->'marks') with ordinality as t(mk, i)));
  end if;
  if q and n->>'type' = 'htmlBlock' and jsonb_typeof(n->'attrs') = 'object' and jsonb_typeof(n->'attrs'->'html') = 'string' then
    out := jsonb_set(out, '{attrs,html}', to_jsonb(regexp_replace(
      n->'attrs'->>'html',
      '\{\{\{([A-Za-z0-9_:-]+):page\}\}\}',
      '{{{\1:text}}}',
      'g')));
  end if;
  if jsonb_typeof(n->'content') = 'array' then
    out := jsonb_set(out, '{content}', (
      select coalesce(jsonb_agg(vocabularies_0007_node(c, q) order by i), '[]'::jsonb)
      from jsonb_array_elements(n->'content') with ordinality as t(c, i)));
  end if;
  return out;
end
$$;

update pages p set doc = vocabularies_0007_node(p.doc, false)
where (p.doc::text like '%"paramType": "page"%' or p.doc::text like '%:page}}}%')
  and vocabularies_0007_node(p.doc, false) is distinct from p.doc;

update page_versions v set doc = vocabularies_0007_node(v.doc, false)
where (v.doc::text like '%"paramType": "page"%' or v.doc::text like '%:page}}}%')
  and vocabularies_0007_node(v.doc, false) is distinct from v.doc;

drop function vocabularies_0007_node(jsonb, boolean);
