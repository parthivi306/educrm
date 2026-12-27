import { describe, expect, it } from 'vitest';
import { guessCourse, guessLanguage, readName } from '../../src/shared/firstMessage.ts';

describe('a first message is read for language and course', () => {
  it.each([
    ['Hi, which online MBA is good for working people?', 'en', 'mba'],
    ['Namaste, MCA ki fees kitni hai?', 'hi', 'mca'],
    ['मुझे ऑनलाइन एमए करना है', 'hi', 'unsure'],
    ['Do you help with M.Com admission?', 'en', 'mcom'],
    ['B.Com ke baad MBA karna hai', 'hi', 'unsure'],
    ['ma ko bata diya hai', 'hi', 'unsure'],
    ['I want to do MA in English', 'en', 'ma'],
    ['Is there a degree in design?', 'en', 'unsure'],
  ] as const)('%s', (text, language, course) => {
    expect([guessLanguage(text), guessCourse(text)]).toEqual([language, course]);
  });
});

describe('a profile name is used only if it is a name', () => {
  it.each([
    ['Zoya Merchant', 'Zoya Merchant'],
    ['❤️ Rocky ❤️', 'Rocky'],
    ['  सुनीता   पवार ', 'सुनीता पवार'],
    ['O’Brien', 'O’Brien'],
    ['98765 43210', null],
    ['🔥🔥🔥', null],
    ['', null],
    [null, null],
  ])('%s', (raw, name) => expect(readName(raw)).toBe(name));
});
