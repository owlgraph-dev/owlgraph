// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page as screen, userEvent } from 'vitest/browser';
import PagePropertiesDialog from './PagePropertiesDialog.svelte';
import type { NodeClassOption } from '../nodeClass';

// Picking classes is the route's PATCH and reload; the test plays the reload
// back by handing the dialog the classes' definitions, as classFields would.

const WORK_PACKAGE: NodeClassOption = { id: 'c-work-package', slug: 'work-package', label: 'Work package', description: '', parentId: null, depth: 0 };
const REPORT: NodeClassOption = { id: 'c-report', slug: 'report', label: 'Report', description: '', parentId: null, depth: 0 };
// A class documents usually have: offered to a page all the same.
const INVOICE: NodeClassOption = { id: 'c-invoice', slug: 'invoice', label: 'Invoice', description: '', parentId: null, depth: 0 };
// The core group's definitions, the work package's fields.
const CORE_FIELDS = [
  { name: 'core:status', label: 'Status', datatype: 'text', description: '' },
  { name: 'core:priority', label: 'Priority', datatype: 'text', description: '' },
];
const CORE_GROUP = { slug: 'core', label: 'Core', from: { classId: WORK_PACKAGE.id, label: WORK_PACKAGE.label } };
const STATUS = 'e2e-classified';

describe('a classified page’s properties dialog', () => {
  it('gives a page any number of classes, any class there is, shows a picked class’s fields prefilled from the page’s values across closing and reopening, and turns them back into free properties when no class is left', async () => {
    const onSetNodeClasses = vi.fn(async (ids: string[]) => {
      // The route's reload: the page's classes and their fields.
      const fields = ids.includes(WORK_PACKAGE.id);
      await view.rerender({ nodeClassIds: ids, classDefinitions: fields ? CORE_FIELDS : [], classGroups: fields ? [CORE_GROUP] : [] });
      return { ok: true };
    });
    const view = await render(PagePropertiesDialog, {
      open: true,
      manualProperties: [{ name: 'core:status', value: STATUS }],
      onSetManualProperties: vi.fn(),
      vocabularies: [{ prefix: 'core', label: 'Core', description: '' }],
      nodeClassIds: [],
      nodeClasses: [WORK_PACKAGE, REPORT, INVOICE],
      onSetNodeClasses,
    });
    const dialog = screen.getByRole('dialog');
    const classes = dialog.getByRole('combobox', { name: 'Classes', exact: true });
    const classFields = dialog.getByRole('button', { name: /\(\d+\)$/ });

    // A plain page has no class.
    await expect.element(classes).toHaveTextContent('No class');
    await expect.element(classFields).not.toBeInTheDocument();
    await expect.element(dialog.getByText(STATUS, { exact: true })).toBeVisible();

    // Two classes picked; every class is on offer.
    await classes.click();
    await expect.element(screen.getByRole('option', { name: 'Invoice', exact: true })).toBeVisible();
    await screen.getByRole('option', { name: 'Work package', exact: true }).click();
    expect(onSetNodeClasses).toHaveBeenLastCalledWith([WORK_PACKAGE.id]);
    await screen.getByRole('option', { name: 'Report', exact: true }).click();
    expect(onSetNodeClasses).toHaveBeenLastCalledWith([WORK_PACKAGE.id, REPORT.id]);
    await userEvent.keyboard('{Escape}');
    await expect.element(classes).toHaveTextContent('Work package, Report');

    // The work package's fields appear in place, the page-wide value in its field.
    await expect.element(classFields).toMatchTextContent('Class fields (2)');
    await classFields.click();
    await expect.element(dialog.getByLabelText('Status', { exact: true })).toHaveValue(STATUS);
    await expect.element(dialog.getByLabelText('Priority', { exact: true })).toHaveValue('');
    await expect.element(dialog.getByText(STATUS, { exact: true })).not.toBeInTheDocument();

    // Closed and reopened through the prop, as the host's binding does.
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect.element(dialog).not.toBeInTheDocument();
    await view.rerender({ open: false });
    await view.rerender({ open: true });
    await expect.element(dialog).toBeVisible();
    await expect.element(classes).toHaveTextContent('Work package, Report');
    await expect.element(classFields).toBeVisible();

    // Both taken away: no class again, the value a free property.
    await classes.click();
    await screen.getByRole('option', { name: 'Work package', exact: true }).click();
    await screen.getByRole('option', { name: 'Report', exact: true }).click();
    await userEvent.keyboard('{Escape}');
    expect(onSetNodeClasses).toHaveBeenLastCalledWith([]);
    await expect.element(classes).toHaveTextContent('No class');
    await expect.element(classFields).not.toBeInTheDocument();
    await expect.element(dialog.getByLabelText('Priority', { exact: true })).not.toBeInTheDocument();
    await expect.element(dialog.getByText(STATUS, { exact: true })).toBeVisible();
  });
});
