import { Injectable } from '@nestjs/common';
import { SkillLibrary, type Skill } from '@pgege/kaboo-workspace/skills';
import path from 'node:path';

export type Audience = 'merchant' | 'shopper';

export const AUDIENCES: readonly Audience[] = ['merchant', 'shopper'];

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

const LOADED = 'Follow these steps for this task. They take priority over conflicting general guidance.';

export function isAudience(value: string): value is Audience {
  return (AUDIENCES as readonly string[]).includes(value);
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

/** A skill from the Agent Skills library, as the recipe tools see it. */
export function recipeOf(skill: Skill): Recipe {
  const title = typeof skill.metadata.title === 'string' && skill.metadata.title ? skill.metadata.title : skill.name;
  if (title.length > 80) throw new Error(`${skill.name}: metadata.title is up to 80 characters`);
  if (skill.description.length > 300) throw new Error(`${skill.name}: description is up to 300 characters`);
  if (!skill.audiences.length || !skill.audiences.every(isAudience)) throw new Error(`${skill.name}: metadata.audiences lists merchant or shopper`);
  if (!skill.body) throw new Error(`${skill.name}: the skill has no steps`);
  return { name: skill.name, title, description: skill.description, audience: skill.audiences as Audience[], body: skill.body, sections: sectionsOf(title, skill.body) };
}

/**
 * The recipes: skills in the open Agent Skills format, one folder each (`skills/<name>/SKILL.md`, with `title` and
 * `audiences` under `metadata`), read with kaboo-workspace's skill library.
 */
export function loadRecipes(dir: string): Recipe[] {
  const recipes = SkillLibrary.load(dir).skills.map(recipeOf);
  if (!recipes.length) throw new Error(`no skills in ${dir}`);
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
  // The merchant assistant reads skills as files in its computer; the shopper assistant loads them with a tool.
  const how =
    audience === 'merchant'
      ? 'These skills are NOT read yet. Before starting any task, check whether one of them covers it, and read it in\n' +
        'your computer with `cat /skills/<name>/SKILL.md` if so. Do the work only after reading it. If a skill you read\n' +
        'earlier is no longer visible in your context (long chats compress old messages), read it again.\n\n'
      : 'These recipes are NOT loaded yet. Before starting any task, check whether one of them covers it, and call\n' +
        '`skills___load_skill` with its name if so. Do the work only after the relevant recipe is loaded. If a recipe you\n' +
        'loaded earlier is no longer visible in your context (long chats compress old messages), load it again.\n\n';
  return `<available_skills>\n${how}${lines.join('\n')}\n</available_skills>`;
}

@Injectable()
export class RecipeLibrary {
  readonly recipes = loadRecipes(path.resolve(process.env.SKILLS_DIR ?? 'skills'));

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
