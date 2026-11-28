-- SPDX-License-Identifier: AGPL-3.0-only
-- Copyright (C) 2026 Alexander Rensch
-- This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

-- A node has at most one body, named by its kind, and the type classes go
-- (docs/adr/0026-a-node-has-at-most-one-body-named-by-its-kind.md): the
-- node's type becomes its kind of body, which may be empty; the classes
-- page, document and collection and the root above them stop being classes;
-- a class below one moves to the top, and can be given to any node. Nothing a
-- class of the instance's own making holds is lost
-- (docs/features/006-semantic-layer.md, criteria 34 and 35).
--
-- What a type class said, the kind of body says: in the filters a query block
-- stores, in every page and every stored version of one, a condition on a type
-- class becomes the same condition on the kind of body, and the field and the
-- binding key `type` become `body`
-- (docs/adr/0029-the-public-api-writes-through-rest-and-queries-through-graphql.md).
-- The field groups a type class carried are kept for its kind of body.
--
-- A link stops storing its target's slug: an inline link and a quick link
-- name their target by its id alone.
--
-- src/lib/platform/nodeBodiesMigration.int.test.ts holds the rewrite of stored
-- content; the functions below are this file's alone.

-- The rewrite of stored content comes first, while the classes it reads are
-- still there. `types` maps a type class's id to its kind, `root` is the root
-- class's id.

-- One condition. A condition on a type class becomes one on the kind of body,
-- "exactly" one adds "and has no class"; one on the root class matched every
-- node or none, and still does.
create function bodies_0005_leaf(f jsonb, types jsonb, root text) returns jsonb language plpgsql immutable as $$
declare
  c jsonb := f->'intrinsic';
  op text := c->>'operator';
  exact boolean := coalesce(c->>'classMatch', '') = 'EXACT';
  ids text[];
  id text;
  kinds text[] := '{}';
  others text[] := '{}';
  has_root boolean := false;
  has_class constant jsonb := '{"intrinsic": {"field": "CLASS_ID", "operator": "EXISTS"}}';
  no_class constant jsonb := '{"intrinsic": {"field": "CLASS_ID", "operator": "NOT_EXISTS"}}';
  every_node jsonb;
  no_node jsonb;
  on_kinds jsonb;
  parts jsonb := '[]';
begin
  if c->>'field' = 'TYPE' then
    return jsonb_set(f, '{intrinsic,field}', '"BODY"');
  end if;
  if c->>'field' is distinct from 'CLASS_ID' then
    return f;
  end if;
  if op = 'IN' and jsonb_typeof(c->'values') = 'array' then
    ids := array(select jsonb_array_elements_text(c->'values'));
  elsif op in ('EQ', 'NEQ') and jsonb_typeof(c->'value') = 'string' then
    ids := array[c->>'value'];
  else
    return f;
  end if;
  foreach id in array ids loop
    if types ? id then
      if not ((types->>id) = any(kinds)) then
        kinds := kinds || (types->>id);
      end if;
    elsif id = root then
      has_root := true;
    elsif not (id = any(others)) then
      others := others || id;
    end if;
  end loop;
  if cardinality(kinds) = 0 and not has_root then
    return f;
  end if;

  every_node := jsonb_build_object('or', jsonb_build_array(has_class, no_class));
  no_node := jsonb_build_object('and', jsonb_build_array(has_class, no_class));
  on_kinds := case
    when op = 'IN' then jsonb_build_object('intrinsic', jsonb_build_object('field', 'BODY', 'operator', 'IN', 'values', to_jsonb(kinds)))
    else jsonb_build_object('intrinsic', jsonb_build_object('field', 'BODY', 'operator', op, 'value', kinds[1]))
  end;

  if op = 'EQ' then
    if has_root then
      return case when exact then no_node else every_node end;
    end if;
    return case when exact then jsonb_build_object('and', jsonb_build_array(on_kinds, no_class)) else on_kinds end;
  end if;

  if op = 'NEQ' then
    if has_root then
      return case when exact then every_node else no_node end;
    end if;
    return case when exact then jsonb_build_object('or', jsonb_build_array(on_kinds, has_class)) else on_kinds end;
  end if;

  -- IN: one of a node's classes is one of them.
  if not exact and has_root then
    return every_node;
  end if;
  if cardinality(kinds) > 0 then
    parts := parts || jsonb_build_array(case when exact then jsonb_build_object('and', jsonb_build_array(on_kinds, no_class)) else on_kinds end);
  end if;
  if cardinality(others) > 0 then
    parts := parts || jsonb_build_array(jsonb_build_object('intrinsic',
      jsonb_build_object('field', 'CLASS_ID', 'operator', 'IN', 'values', to_jsonb(others))
        || case when exact then '{"classMatch": "EXACT"}'::jsonb else '{}'::jsonb end));
  end if;
  if jsonb_array_length(parts) = 0 then
    return no_node;
  end if;
  if jsonb_array_length(parts) = 1 then
    return parts->0;
  end if;
  return jsonb_build_object('or', parts);
end
$$;

-- A filter at any depth of and/or. A condition rewritten into a group of the
-- same combinator as the group it sits in joins that group, so a filter grows
-- deeper only where it must.
create function bodies_0005_filter(f jsonb, types jsonb, root text) returns jsonb language plpgsql immutable as $$
declare
  out jsonb := f;
  op text;
  kids jsonb;
  e jsonb;
  r jsonb;
begin
  if f is null or jsonb_typeof(f) <> 'object' then
    return f;
  end if;
  if jsonb_typeof(f->'intrinsic') = 'object' then
    return bodies_0005_leaf(f, types, root);
  end if;
  foreach op in array array['and', 'or'] loop
    if jsonb_typeof(f->op) = 'array' then
      kids := '[]';
      for e in select x from jsonb_array_elements(f->op) with ordinality as t(x, i) order by i loop
        r := bodies_0005_filter(e, types, root);
        if jsonb_typeof(e->'intrinsic') = 'object' and r is distinct from e and jsonb_typeof(r->op) = 'array' then
          kids := kids || (r->op);
        else
          kids := kids || jsonb_build_array(r);
        end if;
      end loop;
      out := jsonb_set(out, array[op], kids);
    end if;
  end loop;
  return out;
end
$$;

create function bodies_0005_mapping(m jsonb) returns jsonb language plpgsql immutable as $$
begin
  if m is null or jsonb_typeof(m) <> 'object' then
    return m;
  end if;
  return (
    select coalesce(jsonb_object_agg(
      case when k = 'type' and m->'body' is null then 'body' else k end,
      case when jsonb_typeof(v) = 'object' and v->>'source' = 'type' then jsonb_set(v, '{source}', '"body"') else v end
    ), '{}'::jsonb)
    from jsonb_each(m) as e(k, v));
end
$$;

-- What a query block stores: its own filter, a traversal's start and each of
-- its steps, an intrinsic sort and the template's mapping.
create function bodies_0005_query_attrs(a jsonb, types jsonb, root text) returns jsonb language plpgsql immutable as $$
declare
  out jsonb := a;
  t jsonb;
begin
  if jsonb_typeof(a->'filter') = 'object' then
    out := jsonb_set(out, '{filter}', bodies_0005_filter(a->'filter', types, root));
  end if;
  if jsonb_typeof(a->'traversal') = 'object' then
    t := a->'traversal';
    if jsonb_typeof(t->'start') = 'object' and jsonb_typeof(t->'start'->'filter') = 'object' then
      t := jsonb_set(t, '{start,filter}', bodies_0005_filter(t->'start'->'filter', types, root));
    end if;
    if jsonb_typeof(t->'steps') = 'array' then
      t := jsonb_set(t, '{steps}', (
        select coalesce(jsonb_agg(
          case when jsonb_typeof(s) = 'object' and jsonb_typeof(s->'targetFilter') = 'object'
            then jsonb_set(s, '{targetFilter}', bodies_0005_filter(s->'targetFilter', types, root))
            else s end
          order by i), '[]'::jsonb)
        from jsonb_array_elements(t->'steps') with ordinality as x(s, i)));
    end if;
    out := jsonb_set(out, '{traversal}', t);
  end if;
  if jsonb_typeof(a->'orderBy') = 'object' and a->'orderBy'->>'kind' = 'INTRINSIC' and a->'orderBy'->>'name' = 'type' then
    out := jsonb_set(out, '{orderBy,name}', '"body"');
  end if;
  if jsonb_typeof(a->'mapping') = 'object' then
    out := jsonb_set(out, '{mapping}', bodies_0005_mapping(a->'mapping'));
  end if;
  return out;
end
$$;

-- A node of a stored document; `in_query` once inside a query block, where a
-- parameter mark named exactly `type` and an HTML block's {{{type}}} or
-- {{{type:<datatype>}}} token are the binding key. A link's stored slug goes
-- wherever it is.
create function bodies_0005_node(n jsonb, in_query boolean, types jsonb, root text) returns jsonb language plpgsql immutable as $$
declare
  out jsonb := n;
  q boolean := in_query;
begin
  if n is null or jsonb_typeof(n) <> 'object' then
    return n;
  end if;
  if n->>'type' = 'queryBlock' and jsonb_typeof(n->'attrs') = 'object' then
    q := true;
    out := jsonb_set(out, '{attrs}', bodies_0005_query_attrs(n->'attrs', types, root));
  end if;
  if n->>'type' = 'quickLink' and jsonb_typeof(n->'attrs') = 'object' and n->'attrs' ? 'targetSlug' then
    out := jsonb_set(out, '{attrs}', (out->'attrs') - 'targetSlug');
  end if;
  if n->>'type' = 'text' and jsonb_typeof(n->'marks') = 'array' then
    out := jsonb_set(out, '{marks}', (
      select coalesce(jsonb_agg(
        case
          when jsonb_typeof(mk) = 'object' and mk->>'type' = 'pageLink' and jsonb_typeof(mk->'attrs') = 'object' and mk->'attrs' ? 'targetSlug'
            then jsonb_set(mk, '{attrs}', (mk->'attrs') - 'targetSlug')
          when q and jsonb_typeof(mk) = 'object' and mk->>'type' = 'semanticProperty' and mk->'attrs'->>'propName' = 'type'
            then jsonb_set(mk, '{attrs,propName}', '"body"')
          else mk end
        order by i), '[]'::jsonb)
      from jsonb_array_elements(n->'marks') with ordinality as t(mk, i)));
  end if;
  if q and n->>'type' = 'htmlBlock' and jsonb_typeof(n->'attrs') = 'object' and jsonb_typeof(n->'attrs'->'html') = 'string' then
    out := jsonb_set(out, '{attrs,html}', to_jsonb(regexp_replace(
      n->'attrs'->>'html',
      '\{\{\{type(:(text|longtext|number|date|boolean|url|page))?\}\}\}',
      '{{{body\1}}}',
      'g')));
  end if;
  if jsonb_typeof(n->'content') = 'array' then
    out := jsonb_set(out, '{content}', (
      select coalesce(jsonb_agg(bodies_0005_node(c, q, types, root) order by i), '[]'::jsonb)
      from jsonb_array_elements(n->'content') with ordinality as t(c, i)));
  end if;
  return out;
end
$$;

update pages p set doc = bodies_0005_node(p.doc, false, c.types, c.root)
from (select
    coalesce((select jsonb_object_agg(id::text, slug) from node_classes where kind = 'type'), '{}'::jsonb) as types,
    (select id::text from node_classes where kind = 'root') as root) c
where (p.doc::text like '%"queryBlock"%' or p.doc::text like '%"targetSlug"%')
  and bodies_0005_node(p.doc, false, c.types, c.root) is distinct from p.doc;

update page_versions v set doc = bodies_0005_node(v.doc, false, c.types, c.root)
from (select
    coalesce((select jsonb_object_agg(id::text, slug) from node_classes where kind = 'type'), '{}'::jsonb) as types,
    (select id::text from node_classes where kind = 'root') as root) c
where (v.doc::text like '%"queryBlock"%' or v.doc::text like '%"targetSlug"%')
  and bodies_0005_node(v.doc, false, c.types, c.root) is distinct from v.doc;

drop function bodies_0005_node(jsonb, boolean, jsonb, text);
drop function bodies_0005_query_attrs(jsonb, jsonb, text);
drop function bodies_0005_mapping(jsonb);
drop function bodies_0005_filter(jsonb, jsonb, text);
drop function bodies_0005_leaf(jsonb, jsonb, text);

-- The field groups a kind of body shows: its type class's, then the root's,
-- as a node's fields were read up its class chain. They become a shape with
-- the shapes of classes.
create table body_property_groups (
  body text not null,
  property_group text not null,
  position integer not null,
  primary key (body, property_group),
  constraint body_property_groups_body_check check (body in ('page', 'document', 'collection')),
  constraint body_property_groups_group_fkey foreign key (property_group) references property_groups (slug) on delete restrict
);

insert into body_property_groups (body, property_group, position)
select slug, property_group, 0 from node_classes where kind = 'type' and property_group is not null;

insert into body_property_groups (body, property_group, position)
select t.slug, r.property_group, 1
from node_classes t cross join node_classes r
where t.kind = 'type' and r.kind = 'root' and r.property_group is not null
on conflict do nothing;

-- The node's type is its kind of body, and a node may have none.
alter table nodes rename column type to body;
alter table nodes alter column body drop not null;
alter table nodes add constraint nodes_body_check check (body in ('page', 'document', 'collection'));
alter index nodes_type_created_idx rename to nodes_body_created_idx;
alter index nodes_type_updated_idx rename to nodes_body_updated_idx;

-- A statement no longer carries its node's type.
alter table node_class_statements drop constraint node_class_statements_node_fkey;
alter table node_class_statements drop constraint node_class_statements_class_type_fkey;
alter table node_class_statements drop column node_type;
alter table nodes drop constraint nodes_id_type_key;
alter table node_class_statements add constraint node_class_statements_node_fkey
  foreign key (node_id) references nodes (id) on delete cascade;

-- The type classes and the root go, with every statement of one; a class
-- below one moves to the top.
alter table node_classes drop constraint node_classes_shape_check;
alter table node_classes drop constraint node_classes_parent_kind_fkey;
alter table node_classes drop constraint node_classes_parent_node_type_fkey;
update node_classes set parent_id = null
where parent_id in (select id from node_classes where kind in ('type', 'root'));
delete from node_class_statements
where class_id in (select id from node_classes where kind in ('type', 'root'));
delete from node_classes where kind in ('type', 'root');

drop index node_classes_one_root_idx;
alter table node_classes drop constraint node_classes_id_kind_key;
alter table node_classes drop constraint node_classes_id_node_type_key;
alter table node_classes drop constraint node_classes_kind_check;
alter table node_classes drop constraint node_classes_node_type_check;
alter table node_classes
  drop column kind,
  drop column parent_kind,
  drop column node_type,
  drop column parent_node_type;
