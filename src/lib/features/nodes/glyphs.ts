// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// Wherever a node is listed by its kind of body: its glyph (each name exists in
// both the chrome's Icon set and the content glyphs) and its name. A node with
// no body is a node of the graph and nothing more.
import * as m from '#lib/paraglide/messages.js';
import type { BodyKind } from './types';

export const BODY_GLYPH: Readonly<Record<BodyKind, string>> = { page: 'file-text', document: 'file', collection: 'layers' };

export const BODY_LABEL: Readonly<Record<BodyKind, () => string>> = { page: m.node_type_page, document: m.node_type_document, collection: m.node_type_collection };

export const bodyGlyph = (body: BodyKind | null): string => (body ? BODY_GLYPH[body] : 'graph');

export const bodyLabel = (body: BodyKind | null): string => (body ? BODY_LABEL[body]() : m.node_type_none());
