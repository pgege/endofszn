import { Injectable, OnModuleInit } from '@nestjs/common';
import { generateManifest, loadSchema, type Manifest, type Overlay } from '@pgege/kaboo-workspace/manifest';
import { DockerProvider, E2BProvider, SqlStore, Workspace, type RunContext, type Sandbox, type SandboxProvider } from '@pgege/kaboo-workspace/server';
import { syncSkills } from '@pgege/kaboo-workspace/skills';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { CommerceClient } from './commerce.client';
import { config } from './config';
import { createHash } from 'node:crypto';
import { Database } from './database';
import { DesignsService } from './designs/designs.service';
import { packTar } from './designs/storefront/tar';
import { logLine } from './logging';
import { SkillsClient } from './skills.client';

/** Where the generated manifest goes in each computer (the toolkit reads KABOO_WORKSPACE_MANIFEST). */
const MANIFEST_PATH = '/home/agent/.kaboo-workspace/manifest.json';
const MANIFEST_HASH_PATH = '/home/agent/.kaboo-workspace/manifest.sha256';
/** The storefront template's files, as new designs start from them. */
const TEMPLATE_FOLDER = '/opt/kaboo/template';
/** Where skills are synced; the image links /skills to it (the sync needs to own the folder's parent). */
const SKILLS_FOLDER = '/opt/kaboo/skills';
/** The merchant assistant's computers get the merchant skills. */
const AUDIENCE = 'merchant';

/**
 * The merchant assistant's computers: one per chat, on Docker locally and E2B on AWS, with the generated `eos`
 * manifest, the merchant skills in /skills and a CONTEXT.md, and the `sandbox_run` tool behind it.
 */
@Injectable()
export class ComputersService implements OnModuleInit {
  private workspace?: Workspace;
  private manifest?: Manifest;
  private manifestHash = '';
  /** Each skill's title, from the last bundle synced, for the chat and the activity log. */
  private skillTitles = new Map<string, string>();

  constructor(
    private commerce: CommerceClient,
    private skills: SkillsClient,
    private database: Database,
    private designs: DesignsService,
  ) {}

  /** Starts without waiting for commerce: the manifest is built in the background, retrying until commerce answers. */
  onModuleInit(): void {
    void this.start();
  }

  private async start(): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await this.initialise();
        return;
      } catch (error) {
        const wait = Math.min(30_000, 1_000 * 2 ** Math.min(attempt, 5));
        logLine('warn', { context: 'computers', message: `Not ready yet (attempt ${attempt}): ${(error as Error).message}; trying again in ${wait / 1000}s` });
        await new Promise(resolve => setTimeout(resolve, wait));
      }
    }
  }

  private async initialise(): Promise<void> {
    const store = new SqlStore(this.database.query);
    await store.migrate();
    this.manifest = await this.buildManifest();
    this.manifestHash = createHash('sha256').update(JSON.stringify(this.manifest)).digest('hex');
    this.workspace = new Workspace({
      provider: this.provider(),
      store,
      manifest: this.manifest,
      api: config.computerApi,
      manifestPath: MANIFEST_PATH,
      prepare: sandbox => this.prepare(sandbox),
      refresh: sandbox => this.refresh(sandbox),
      onSkillsRead: (skills, context) => this.skillsRead(skills, context),
      // Each step in the chat, in the merchant's words: the skill's own title, and what git and npm do to a design.
      labels: {
        skillTitle: name => this.skillTitles.get(name),
        skill: title => `Reading the guide: ${title}`,
        programs: {
          'git clone': 'Opening the design',
          'git fetch': 'Getting the latest version',
          'git pull': 'Getting the latest version',
          'git checkout': 'Opening the change request',
          'git switch': 'Opening the change request',
          'git add': '',
          'git commit': 'Saving the changes',
          'git push': 'Saving the design',
          'npm ci': 'Getting the storefront ready',
          'npm install': 'Adding a package',
          'npm run build': 'Building the storefront',
          'npm run typecheck': 'Checking the storefront for mistakes',
          'npm run lint': 'Checking the storefront for mistakes',
        },
        idle: 'Working on it',
      },
    });
    logLine('info', { context: 'computers', message: `Computers on ${config.provider}, eos with ${this.manifest.commands.length} commands` });
  }

  /** The commands computers have (the generated eos manifest), once it's built. */
  get commands(): Manifest | undefined {
    return this.manifest;
  }

  get ready(): Workspace {
    if (!this.workspace) throw new Error('The workspace service is still starting');
    return this.workspace;
  }

  run(context: RunContext, command: string) {
    return this.ready.run(context, command);
  }

  /**
   * The eos manifest from commerce's live Admin API, with the overlay's descriptions and the operations agents may
   * never use left out. Regenerated whenever the service starts, so it always matches the deployed schema.
   */
  async buildManifest(): Promise<Manifest> {
    const overlay = (parseYaml(readFileSync(path.resolve(config.overlayPath), 'utf8')) ?? {}) as Overlay & { exclude?: string[] };
    const sdl = await this.commerce.adminSchema();
    // No raw GraphQL: the agent uses the commands, one per operation it may call.
    return generateManifest(loadSchema(sdl), { tool: 'eos', overlay, exclude: overlay.exclude ?? [], rawApi: false });
  }

  private provider(): SandboxProvider {
    if (config.provider === 'e2b') {
      return new E2BProvider({ template: config.e2bTemplate, allowOut: config.allowOut, cwd: '/home/agent', user: 'agent', connection: config.e2bDomain ? { domain: config.e2bDomain } : {} });
    }
    return new DockerProvider({ image: config.dockerImage, user: 'agent', runArgs: ['--add-host', 'host.docker.internal:host-gateway', '--memory', '2g', '--cpus', '2'] });
  }

  /** A new computer: the manifest, the skills and the context file. */
  private async prepare(sandbox: Sandbox): Promise<void> {
    await this.refresh(sandbox);
    await sandbox.writeFile('/home/agent/CONTEXT.md', CONTEXT);
    // The current storefront template (unbranded), read-only, for bringing template updates into a design with git.
    // One archive, one write: the files one by one cost a round trip each.
    await sandbox.writeFile('/tmp/template.tgz', packTar(Object.entries(await this.designs.starterFiles(null))));
    await sandbox.exec(`mkdir -p ${TEMPLATE_FOLDER} && tar -xzf /tmp/template.tgz -C ${TEMPLATE_FOLDER} && rm /tmp/template.tgz && chmod -R a-w ${TEMPLATE_FOLDER}`);
  }

  /**
   * A command read skills (`cat /skills/<name>/SKILL.md`): commerce records each use against the run, so the changes
   * the run makes name the recipe in the activity log. A failure is logged; it never fails the command.
   */
  private async skillsRead(skills: string[], context: RunContext): Promise<void> {
    for (const skill of skills) {
      await this.commerce
        .skillUsed({ session: context.actingFor, skill, title: this.skillTitles.get(skill) ?? skill, audiences: [AUDIENCE], runId: context.run })
        .catch(error => logLine('warn', { context: 'computers', message: `Recording the use of ${skill} failed: ${String(error)}` }));
    }
  }

  /** Before every command: the current skills (rewritten only when they changed). */
  private async refresh(sandbox: Sandbox): Promise<void> {
    // A computer made before the API changed has an older eos: replace it when the manifest's hash differs.
    if ((await sandbox.readFile(MANIFEST_HASH_PATH))?.toString() !== this.manifestHash) {
      await sandbox.writeFile(MANIFEST_PATH, JSON.stringify(this.manifest));
      await sandbox.writeFile(MANIFEST_HASH_PATH, this.manifestHash);
    }
    const bundle = await this.skills.bundle(AUDIENCE);
    for (const file of bundle.files) {
      const name = /^([^/]+)\/SKILL\.md$/.exec(file.path)?.[1];
      const title = name && /^\s+title:\s*(.+)$/m.exec(file.data.toString('utf8'))?.[1]?.trim();
      if (name) this.skillTitles.set(name, title || name);
    }
    await syncSkills(sandbox, bundle, { folder: SKILLS_FOLDER });
    // The package registry, for installing a design's packages (on AWS its token lasts minutes, so every command).
    await sandbox.writeFile('/home/agent/.npmrc', await this.designs.storefronts.npmrc(), 0o600);
  }
}

export const CONTEXT = `# Your computer

You're working for a merchant in their EndofSzn store, as them, with their permissions. This computer is yours for
this chat: what you put in ~/work stays between commands.

- \`eos\`: the store's command-line tool, one command for every operation. \`eos\` lists the groups, \`eos search <words>\`
  finds a command, \`eos <group> <verb> --help\` shows its flags and examples. Tables by default; \`--json\` / \`--jsonl\` for
  pipes; \`--fields "a b"\` to choose; \`--all\` for every page; \`-q\` for ids or paths only; \`--from <file>\` fills a list
  argument from JSON Lines, a JSON array or CSV, for many changes in one call. Object flags take JSON
  (\`--input '{"id":"12","price":4500}'\`). There is no raw GraphQL: to combine things, choose nested fields with
  \`--fields "name variants { sku price }"\`, or run several commands and join their \`--json\` output with \`jq\`.
- \`/skills/<name>/SKILL.md\`: how to do each kind of task. Read the one that covers your task before starting.
- \`~/files/\`: read-only copies of the chat's files: \`eos files list\`, then \`eos files get --id <id>\`.
- \`~/work/\`: everything you make. \`eos files add --file <path>\` puts a file in the chat for the person;
  \`eos files promote --id <id>\` adds a chat picture to the store (it asks the person).
- \`view <picture>\`: the only way to see a picture (\`eos … -q | view\` for pictures a command saves). PDFs: render pages
  with \`pdftoppm -png -r 80\`, then view them. ImageMagick is \`convert\`; Python has pandas, openpyxl, pdfplumber.
- A command that changes the store asks the person once, for the whole command, before it runs. Look things up and
  compute first, then apply the changes in one command. A change written so it can't be read beforehand (a variable
  as the command name, a call built inside a script) is refused.
- Storefront designs are git repositories. \`eos designs list\` shows them with their \`gitUrl\`; \`git clone <gitUrl> ~/work/<name>\`
  (git signs in for you). Work on a change request: \`eos change-requests open --artifact-id <id> --title "<what>"\`, then
  \`git checkout <its branch>\`, edit, \`npm ci\` once, \`npm run typecheck\` and \`npm run build\` to check, commit and
  \`git push\`: it returns when the server has checked the push, printing each check and the preview's address. Look at the result with \`eos designs screenshot --artifact-id <id> --revision cr/<n> --device phone -q | view\`
  (and desktop). The current storefront template is in /opt/kaboo/template (read-only), for template updates. Merging (\`eos change-requests merge\`) makes the next version; publishing (\`eos designs publish\`) is
  separate and asks the person. Pictures never go in a design: they're store files, used through the kit's Picture.
- Long output is trimmed for you; all of it is in ~/work/.last-output.
`;
