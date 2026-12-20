import { describe, expect, it } from 'vitest';
import { ownAddress } from './appAddress';

const at = (url: string) => new URL(url);

describe('ownAddress', () => {
  it('sends a visitor of another address to the same page', () => {
    expect(ownAddress('https://app.example/', at('https://old.example/?a=1#/organization?org=2'))).toBe(
      'https://app.example/?a=1#/organization?org=2',
    );
  });

  it('stays on the own address', () => {
    expect(ownAddress('https://app.example', at('https://app.example/#/viewer'))).toBeNull();
  });

  it('stays where it is when no address is set (local work)', () => {
    expect(ownAddress(undefined, at('http://localhost:5173/Voidmanager-website/'))).toBeNull();
    expect(ownAddress('', at('http://localhost:5173/Voidmanager-website/'))).toBeNull();
  });
});
