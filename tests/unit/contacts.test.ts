import { describe, expect, it } from 'vitest';
import { findContacts, hideContacts, maskEmail, maskPhone, normaliseIndianMobile } from '../../src/shared/contacts.ts';

describe('contact details typed into text are found', () => {
  for (const text of ['call 98765 43210', '+91-98765-43210', 'fee 45000 9876543210', '९८७६५४३२१०', '98765,43210', '9\u200b876543210', '0 98765 43210', '9 8 7 6 5 4 3 2 1 0', '+44 7911 123456', 'aarav at gmail dot com', 'a.b@x.co.in', 'pay priya@okaxis'])
    it(text, () => expect(findContacts(text)).toHaveLength(1));
});

describe('everyday counselling text is not mistaken for a contact', () => {
  for (const text of ['₹60,000-75,000', '60000-75000 per year', 'look at tawgedu.in', 'MBA-201 batch 2026-27', 'application 2026001234', '₹1,25,000 for 4 semesters', 'meet at 5.30 pm on 12 Jan 2027'])
    it(text, () => expect(findContacts(text)).toHaveLength(0));
});

it('hides the value and keeps the rest of the sentence', () => {
  expect(hideContacts('My new number is 98765 43210, thanks').text).toBe('My new number is [phone number hidden], thanks');
});

it('normalises the ways an Indian mobile is written', () => {
  for (const v of ['9876543210', '09876543210', '+91 98765 43210', '0091-9876543210']) expect(normaliseIndianMobile(v)).toBe('+919876543210');
  for (const v of ['12345', '5876543210', '98765432101234', '']) expect(normaliseIndianMobile(v)).toBeNull();
});
it('accepts a made-up number starting with 5 only when asked to', () => {
  expect(normaliseIndianMobile('5876543210', true)).toBe('+915876543210');
  expect(normaliseIndianMobile('4876543210', true)).toBeNull();
});

it('masks leave nothing usable', () => {
  expect(maskPhone('+919876543210')).toBe('+91 ••••• ••210');
  expect(maskEmail('aarav.sharma@example.com')).toBe('a•••@•••.com');
});
