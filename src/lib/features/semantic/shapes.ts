// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// A shape (docs/architecture/semantic-layer.md, "Shapes"): the properties and
// relationship types the nodes of a class, or of a kind of body, should
// carry, each with whether it is required, how many values it may have and
// its place in the order. A shape is offered and reported, and never refuses
// a save. Plain TypeScript, for the browser and the server alike.
import type { BodyKind } from '#lib/features/nodes/index.ts';
import type { LabelledGround, NodeClassOption } from './nodeClass';

/** Whose shape: a class's, or a kind of body's. */
export type ShapeTarget = { classId: string } | { body: BodyKind };

/** A field as a shape is written: a property's or a relationship type's name. */
export interface ShapeFieldInput {
  term: string;
  required: boolean;
  /** At most this many values; null for any number. */
  maxCount: number | null;
}

export type FieldKind = 'property' | 'relationship';

/** Where an offered field comes from: a class on the node's chains, or its kind of body (classId null), by name. */
export interface NodeFieldSource {
  classId: string | null;
  label: string;
}

/** A field a node is offered, once, with the strictest of the shapes that name it. */
export interface NodeField {
  name: string;
  kind: FieldKind;
  label: string;
  /** A property's datatype; '' for a relationship. */
  datatype: string;
  description: string;
  required: boolean;
  maxCount: number | null;
  /** The nearest shape that names it. */
  from: NodeFieldSource;
  /** The names it counts: itself, and the terms below it (inference by a term's parent). */
  names?: string[];
  /** A relationship field's nodes the reader may read, from the node; empty for a property. */
  related: { id: string; title: string; url: string }[];
  /** A property field's values the reader may read that another node's body states. */
  elsewhere: string[];
}

/** A node's classes, in the order of their names, and the fields its shapes offer, in order. */
export interface NodeFields {
  classes: (NodeClassOption & { overviewPath: string | null })[];
  /** The classes it is of by inference — from a domain or a range, or above a class it has — each with what it follows from, by name. */
  inferredClasses: (NodeClassOption & { overviewPath: string | null; from: LabelledGround[]; fromText: string })[];
  fields: NodeField[];
}

/** What a node lacks, or holds too much of, for one field. */
export interface FieldShortfall {
  name: string;
  label: string;
  problem: 'missing' | 'too_many';
  /** How many values it has. */
  count: number;
  max: number | null;
}

/** The shapes that offered fields, in the order they first contribute one. */
export function fieldSources(fields: readonly NodeField[]): NodeFieldSource[] {
  const out: NodeFieldSource[] = [];
  for (const f of fields) {
    if (!out.some((s) => s.classId === f.from.classId && s.label === f.from.label)) out.push(f.from);
  }
  return out;
}

/**
 * What falls short, from the values given: a property's distinct non-blank
 * values (with those another body states), a relationship's nodes. Only what
 * the reader may read is ever given, so what they may not read counts as
 * absent for them.
 */
export function fieldShortfalls(fields: readonly NodeField[], values: readonly { name: string; value: string }[]): FieldShortfall[] {
  const out: FieldShortfall[] = [];
  for (const f of fields) {
    const names = f.names ?? [f.name];
    const count =
      f.kind === 'relationship'
        ? f.related.length
        : new Set([...values.filter((v) => names.includes(v.name)).map((v) => v.value), ...f.elsewhere].map((v) => v.trim()).filter(Boolean)).size;
    if (f.required && count === 0) out.push({ name: f.name, label: f.label, problem: 'missing', count, max: f.maxCount });
    else if (f.maxCount !== null && count > f.maxCount) out.push({ name: f.name, label: f.label, problem: 'too_many', count, max: f.maxCount });
  }
  return out;
}
