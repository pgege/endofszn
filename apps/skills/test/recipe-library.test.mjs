import assert from 'node:assert/strict';
import { test } from 'node:test';
import { catalogOf, closeMatches, contentOf, LONG_RECIPE, loadRecipes, parseRecipe } from '../dist/recipes/recipe-library.js';

const recipe = (fields, body = '## Steps\nDo the thing.') => `---\n${fields}\n---\n${body}\n`;
const valid = 'name: ship-it\ntitle: Ship it\ndescription: Use when shipping.\naudience: [merchant]';

test('a recipe reads its frontmatter and splits its body into sections', () => {
  const parsed = parseRecipe('ship-it.md', recipe(valid, 'Intro line.\n\n## Read\nRead it.\n\n## Ship\nShip it.'));
  assert.equal(parsed.name, 'ship-it');
  assert.equal(parsed.title, 'Ship it');
  assert.deepEqual(parsed.audience, ['merchant']);
  assert.deepEqual(
    parsed.sections.map(section => section.title),
    ['Ship it', 'Read', 'Ship'],
  );
});

test('a recipe without a title, with an unknown audience or a wrong file name is refused', () => {
  assert.throws(() => parseRecipe('ship-it.md', recipe('name: ship-it\ndescription: x\naudience: [merchant]')), /title/);
  assert.throws(() => parseRecipe('ship-it.md', recipe('name: ship-it\ntitle: Ship\ndescription: x\naudience: [buyer]')), /audience/);
  assert.throws(() => parseRecipe('other.md', recipe(valid)), /named ship-it\.md/);
  assert.throws(() => parseRecipe('ship-it.md', 'no frontmatter'), /frontmatter/);
});

test('every recipe in the repo parses, with unique names, and both assistants have recipes', () => {
  const recipes = loadRecipes('recipes');
  assert.equal(new Set(recipes.map(r => r.name)).size, recipes.length);
  assert.ok(recipes.some(r => r.audience.includes('merchant')));
  assert.ok(recipes.some(r => r.audience.includes('shopper')));
  assert.ok(recipes.some(r => r.name === 'build-a-storefront' && r.audience.includes('merchant')));
  for (const r of recipes) assert.ok(r.body.length <= LONG_RECIPE, `${r.name} is longer than one load`);
});

test('a short recipe loads whole, and a long one lists its sections until asked for some', () => {
  const short = parseRecipe('ship-it.md', recipe(valid));
  assert.match(contentOf(short), /^\[Recipe loaded: Ship it\]/);
  const long = parseRecipe('ship-it.md', recipe(valid, `## Refunds\n${'refund '.repeat(900)}\n\n## Shipping\n${'ship '.repeat(900)}`));
  assert.match(contentOf(long), /Sections:\n- Refunds\n- Shipping/);
  const excerpt = contentOf(long, 'refunds');
  assert.match(excerpt, /^\[Recipe excerpts: Ship it, for "refunds"\]/);
  assert.ok(!excerpt.includes('## Shipping'));
  assert.match(contentOf(long, 'warranty'), /No section mentions "warranty"/);
});

test('an unknown name suggests close recipes', () => {
  const names = loadRecipes('recipes').map(r => r.name);
  assert.ok(closeMatches('copy-products', names).includes('create-a-store-and-copy-products'));
  assert.ok(closeMatches('refund', names).includes('cancel-or-refund-an-order'));
  assert.deepEqual(closeMatches('zzzz', names), []);
});

test('each catalogue lists only its assistant\'s recipes, with the loading rule', () => {
  const recipes = loadRecipes('recipes');
  const merchant = catalogOf(recipes, 'merchant');
  const shopper = catalogOf(recipes, 'shopper');
  assert.match(merchant, /^<available_skills>/);
  assert.match(merchant, /skills___load_skill/);
  assert.ok(merchant.includes('**create-a-product**'));
  assert.ok(!merchant.includes('**manage-the-cart**'));
  assert.ok(shopper.includes('**manage-the-cart**'));
  assert.ok(!shopper.includes('**create-a-product**'));
});
