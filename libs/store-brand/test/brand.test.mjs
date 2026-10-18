import assert from 'node:assert/strict';
import { test } from 'node:test';
import { brandSchema, contrast, readableOn } from '../dist/index.js';

test('a brand takes hex colours, the shipped fonts and corners up to 24px', () => {
    assert.ok(brandSchema.safeParse({ primary: '#1D4ED8', accent: null, headingFont: 'Georgia', bodyFont: 'Inter', radius: '8px' }).success);
    assert.ok(brandSchema.safeParse({}).success);
    assert.match(brandSchema.safeParse({ primary: 'blue' }).error?.issues[0].message ?? '', /six-digit hex/);
    assert.match(brandSchema.safeParse({ radius: '30px' }).error?.issues[0].message ?? '', /up to 24px/);
    assert.equal(brandSchema.safeParse({ headingFont: 'Comic Sans' }).success, false);
    assert.equal(brandSchema.safeParse({ logo: 'x' }).success, false);
});

test('text on a colour is black or white, whichever reads better', () => {
    assert.equal(readableOn('#1D4ED8'), '#ffffff');
    assert.equal(readableOn('#FDE68A'), '#0a0a0a');
    assert.ok(contrast('#ffffff', '#000000') > 20);
});
