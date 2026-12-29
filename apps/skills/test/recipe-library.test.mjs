import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSkill } from '@pgege/kaboo-workspace/skills';
import { catalogOf, closeMatches, contentOf, LONG_RECIPE, loadRecipes, recipeOf } from '../dist/recipes/recipe-library.js';

// A recipe is an Agent Skills folder: SKILL.md with name and description, and title and audiences under metadata.
const parseRecipe = (folder, source) => recipeOf({ ...parseSkill(`/skills/${folder}`, source), files: ['SKILL.md'], dir: `/skills/${folder}` });
const recipe = (fields, body = '## Steps\nDo the thing.') => `---\n${fields}\n---\n${body}\n`;
const valid = 'name: ship-it\ndescription: Use when shipping.\nmetadata:\n  title: Ship it\n  audiences: [merchant]';

test('a recipe reads its frontmatter and splits its body into sections', () => {
  const parsed = parseRecipe('ship-it', recipe(valid, 'Intro line.\n\n## Read\nRead it.\n\n## Ship\nShip it.'));
  assert.equal(parsed.name, 'ship-it');
  assert.equal(parsed.title, 'Ship it');
  assert.deepEqual(parsed.audience, ['merchant']);
  assert.deepEqual(
    parsed.sections.map(section => section.title),
    ['Ship it', 'Read', 'Ship'],
  );
});

test('a recipe with an unknown audience, no audience, a wrong folder or no frontmatter is refused; no title uses the name', () => {
  assert.equal(parseRecipe('ship-it', recipe('name: ship-it\ndescription: x\nmetadata:\n  audiences: [merchant]')).title, 'ship-it');
  assert.throws(() => parseRecipe('ship-it', recipe('name: ship-it\ndescription: x\nmetadata:\n  title: Ship\n  audiences: [buyer]')), /audiences/);
  assert.throws(() => parseRecipe('ship-it', recipe('name: ship-it\ndescription: x')), /audiences/);
  assert.throws(() => parseRecipe('other', recipe(valid)), /must match its folder/);
  assert.throws(() => parseRecipe('ship-it', 'no frontmatter'), /frontmatter/);
});

test('every recipe in the repo parses, with unique names, and both assistants have recipes', () => {
  const recipes = loadRecipes('skills');
  assert.equal(new Set(recipes.map(r => r.name)).size, recipes.length);
  assert.ok(recipes.some(r => r.audience.includes('merchant')));
  assert.ok(recipes.some(r => r.audience.includes('shopper')));
  assert.ok(recipes.some(r => r.name === 'build-a-storefront' && r.audience.includes('merchant')));
  for (const r of recipes) assert.ok(r.body.length <= LONG_RECIPE, `${r.name} is longer than one load`);
});

test('a short recipe loads whole, and a long one lists its sections until asked for some', () => {
  const short = parseRecipe('ship-it', recipe(valid));
  assert.match(contentOf(short), /^\[Recipe loaded: Ship it\]/);
  const long = parseRecipe('ship-it', recipe(valid, `## Refunds\n${'refund '.repeat(900)}\n\n## Shipping\n${'ship '.repeat(900)}`));
  assert.match(contentOf(long), /Sections:\n- Refunds\n- Shipping/);
  const excerpt = contentOf(long, 'refunds');
  assert.match(excerpt, /^\[Recipe excerpts: Ship it, for "refunds"\]/);
  assert.ok(!excerpt.includes('## Shipping'));
  assert.match(contentOf(long, 'warranty'), /No section mentions "warranty"/);
});

test('an unknown name suggests close recipes', () => {
  const names = loadRecipes('skills').map(r => r.name);
  assert.ok(closeMatches('copy-products', names).includes('create-a-store-and-copy-products'));
  assert.ok(closeMatches('refund', names).includes('cancel-or-refund-an-order'));
  assert.deepEqual(closeMatches('zzzz', names), []);
});

test('each catalogue lists only its assistant\'s recipes, with how to read them', () => {
  const recipes = loadRecipes('skills');
  const merchant = catalogOf(recipes, 'merchant');
  const shopper = catalogOf(recipes, 'shopper');
  assert.match(merchant, /^<available_skills>/);
  // The merchant assistant reads skills as files in its computer; the shopper assistant loads them with a tool.
  assert.match(merchant, /cat \/skills\/<name>\/SKILL\.md/);
  assert.doesNotMatch(merchant, /skills___load_skill/);
  assert.match(shopper, /skills___load_skill/);
  assert.ok(merchant.includes('**create-a-product**'));
  assert.ok(!merchant.includes('**manage-the-cart**'));
  assert.ok(shopper.includes('**manage-the-cart**'));
  assert.ok(!shopper.includes('**create-a-product**'));
});
