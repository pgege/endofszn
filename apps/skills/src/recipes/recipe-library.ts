import { Injectable } from '@nestjs/common';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

export type Audience = 'merchant' | 'shopper' | 'ui-expert' | 'builder';

export const AUDIENCES: readonly Audience[] = ['merchant', 'shopper', 'ui-expert', 'builder'];

export interface Section {
  title: string;
  text: string;
}

export interface Recipe {
  name: string;
  title: string;
  description: string;
  audience: Audience[];
  body: string;
  sections: Section[];
}

export const LONG_RECIPE = 6000;

const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;
const LOADED = 'Follow these steps for this task. They take priority over conflicting general guidance.';

export function isAudience(value: string): value is Audience {
  return (AUDIENCES as readonly string[]).includes(value);
}

function fieldsOf(frontmatter: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const line of frontmatter.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = /^([a-z]+):\s*(.*)$/.exec(line);
    if (!match) throw new Error(`cannot read the line "${line}"`);
    fields[match[1]] = match[2].trim();
  }
  return fields;
}

function sectionsOf(title: string, body: string): Section[] {
  const sections: Section[] = [];
  let current: Section = { title, text: '' };
  for (const line of body.split(/\r?\n/)) {
    const heading = /^##\s+(.+)$/.exec(line);
    if (heading) {
      if (current.text.trim()) sections.push({ title: current.title, text: current.text.trim() });
      current = { title: heading[1].trim(), text: `${line}\n` };
    } else {
      current.text += `${line}\n`;
    }
  }
  if (current.text.trim()) sections.push({ title: current.title, text: current.text.trim() });
  return sections;
}

export function parseRecipe(file: string, source: string): Recipe {
  const match = FRONTMATTER.exec(source);
  if (!match) throw new Error(`${file}: a recipe starts with --- frontmatter ---`);
  let fields: Record<string, string>;
  try {
    fields = fieldsOf(match[1]);
  } catch (error) {
    throw new Error(`${file}: ${(error as Error).message}`);
  }
  const name = fields.name ?? '';
  if (!NAME.test(name)) throw new Error(`${file}: name must be lowercase words joined by hyphens`);
  if (`${name}.md` !== path.basename(file)) throw new Error(`${file}: the file must be named ${name}.md`);
  const title = fields.title ?? '';
  if (!title || title.length > 80) throw new Error(`${file}: title is 1 to 80 characters`);
  const description = fields.description ?? '';
  if (!description || description.length > 300) throw new Error(`${file}: description is 1 to 300 characters`);
  const audience = (fields.audience ?? '')
    .replace(/^\[|\]$/g, '')
    .split(',')
    .map(value => value.trim())
    .filter(Boolean);
  if (!audience.length || !audience.every(isAudience)) throw new Error(`${file}: audience lists merchant, shopper, ui-expert or builder`);
  const body = match[2].trim();
  if (!body) throw new Error(`${file}: the recipe has no steps`);
  return { name, title, description, audience: audience as Audience[], body, sections: sectionsOf(title, body) };
}

export function loadRecipes(dir: string): Recipe[] {
  const recipes = readdirSync(dir)
    .filter(file => file.endsWith('.md'))
    .sort()
    .map(file => parseRecipe(file, readFileSync(path.join(dir, file), 'utf8')));
  const seen = new Set<string>();
  for (const recipe of recipes) {
    if (seen.has(recipe.name)) throw new Error(`two recipes are named ${recipe.name}`);
    seen.add(recipe.name);
  }
  if (!recipes.length) throw new Error(`no recipes in ${dir}`);
  return recipes;
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const current = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = current;
    }
  }
  return row[b.length];
}

export function closeMatches(wanted: string, names: string[], count = 3): string[] {
  const words = new Set(wanted.toLowerCase().split(/[^a-z0-9]+/).filter(word => word.length > 2));
  return names
    .map(name => {
      const shared = name.split('-').filter(word => words.has(word)).length;
      const similarity = 1 - distance(wanted.toLowerCase(), name) / Math.max(wanted.length, name.length, 1);
      return { name, score: shared + similarity };
    })
    .filter(match => match.score >= 0.6)
    .sort((a, b) => b.score - a.score)
    .slice(0, count)
    .map(match => match.name);
}

export function contentOf(recipe: Recipe, query?: string): string {
  const search = query?.trim();
  if (!search) {
    if (recipe.body.length <= LONG_RECIPE) return `[Recipe loaded: ${recipe.title}]\n${LOADED}\n\n${recipe.body}`;
    return (
      `[Recipe: ${recipe.title}]\nThis is a long recipe. Call load_skill again with query set to what you need, and it ` +
      `returns the matching sections.\n\nSections:\n${recipe.sections.map(section => `- ${section.title}`).join('\n')}`
    );
  }
  const words = search.toLowerCase().split(/\s+/).filter(word => word.length > 2);
  const matches = recipe.sections
    .map(section => {
      const text = `${section.title}\n${section.text}`.toLowerCase();
      return { section, score: words.filter(word => text.includes(word)).length };
    })
    .filter(match => match.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
  if (!matches.length) {
    return `[Recipe: ${recipe.title}]\nNo section mentions "${search}". Try other words, or load it without query for its section list.`;
  }
  return `[Recipe excerpts: ${recipe.title}, for "${search}"]\n${LOADED}\n\n${matches.map(match => match.section.text).join('\n\n---\n\n')}`;
}

export function catalogOf(recipes: Recipe[], audience: Audience): string {
  const lines = recipes
    .filter(recipe => recipe.audience.includes(audience))
    .map(recipe => `- **${recipe.name}** (${recipe.title}): ${recipe.description}`);
  return (
    '<available_skills>\n' +
    'These recipes are NOT loaded yet. Before starting any task, check whether one of them covers it, and call\n' +
    '`skills___load_skill` with its name if so. Do the work only after the relevant recipe is loaded. If a recipe you\n' +
    'loaded earlier is no longer visible in your context (long chats compress old messages), load it again.\n\n' +
    `${lines.join('\n')}\n</available_skills>`
  );
}

@Injectable()
export class RecipeLibrary {
  readonly recipes = loadRecipes(path.resolve(process.env.SKILLS_RECIPES_DIR ?? 'recipes'));

  find(name: string): Recipe | undefined {
    const wanted = name.trim().toLowerCase();
    return this.recipes.find(recipe => recipe.name === wanted);
  }

  names(): string[] {
    return this.recipes.map(recipe => recipe.name);
  }

  catalog(audience: Audience): string {
    return catalogOf(this.recipes, audience);
  }
}
