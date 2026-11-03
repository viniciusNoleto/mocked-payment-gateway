import { pickActiveSection } from '~/utils/activeSection';

const IDS = ['a', 'b', 'c'];

describe('pickActiveSection', () => {
  it('starts on the first section before any of them reaches the reading line', () => {
    expect(pickActiveSection(IDS, [200, 900, 1600], 96, false)).toBe('a');
  });

  it('picks the last section whose top passed the reading line', () => {
    expect(pickActiveSection(IDS, [-800, 40, 700], 96, false)).toBe('b');
    expect(pickActiveSection(IDS, [-800, 96, 700], 96, false)).toBe('b');
  });

  it('picks the last section at the bottom of the page, even if it never reached the line', () => {
    expect(pickActiveSection(IDS, [-1600, -400, 500], 96, true)).toBe('c');
  });

  it('has nothing to pick without sections', () => {
    expect(pickActiveSection([], [], 96, false)).toBeNull();
  });
});
