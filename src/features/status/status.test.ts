import { describe, expect, it } from 'vitest';
import { APPROVAL_STATUSES } from '../../data/schema';
import { bulkChoices, listChoices, nextInFlow, planNextStep } from './status';

describe('nextInFlow', () => {
  it('follows the review flow and sends rejected voids back for review', () => {
    expect(nextInFlow('concept')).toBe('open for review');
    expect(nextInFlow('open for review')).toBe('approved');
    expect(nextInFlow('approved')).toBe('released for execution');
    expect(nextInFlow('released for execution')).toBe('executed');
    expect(nextInFlow('executed')).toBeNull();
    expect(nextInFlow('rejected')).toBe('open for review');
  });
});

describe('planNextStep', () => {
  it('offers the next status as the main action when the server allows it', () => {
    const plan = planNextStep('open for review', [
      { status: 'approved', warning: null },
      { status: 'rejected', warning: null },
    ]);
    expect(plan.primary?.status).toBe('approved');
    expect(plan.others.map((c) => c.status)).toEqual(['rejected']);
  });

  it('has no main action when the next status is not allowed', () => {
    const plan = planNextStep('open for review', [{ status: 'concept', warning: 'Had a review status.' }]);
    expect(plan.primary).toBeNull();
    expect(plan.others).toHaveLength(1);
  });

  it('offers every other status when the source does not say what is allowed', () => {
    const plan = planNextStep('concept', null);
    expect(plan.primary?.status).toBe('open for review');
    expect(plan.others).toHaveLength(4);
  });
});

describe('listChoices and bulkChoices', () => {
  it('offers what the source allows, without the current status', () => {
    expect(listChoices({ status: 'open for review', allowedStatuses: ['approved', 'open for review', 'executed'] })).toEqual([
      'approved',
      'executed',
    ]);
    expect(listChoices({ status: 'approved', allowedStatuses: [] })).toEqual([]);
  });

  it('offers every other status when the source does not say', () => {
    expect(listChoices({ status: 'concept' })).toEqual(APPROVAL_STATUSES.filter((s) => s !== 'concept'));
  });

  it('offers for a selection only what every selected void may be given', () => {
    expect(bulkChoices([{ allowedStatuses: ['approved', 'rejected'] }, { allowedStatuses: ['rejected', 'executed'] }])).toEqual([
      'rejected',
    ]);
    expect(bulkChoices([{ allowedStatuses: ['approved'] }, {}])).toEqual(['approved']);
    expect(bulkChoices([])).toEqual([...APPROVAL_STATUSES]);
  });
});
