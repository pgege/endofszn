import { Injectable, OnModuleInit } from '@nestjs/common';
import { generateManifest, loadSchema, type Manifest, type Overlay } from '@pgege/kaboo-workspace/manifest';
import { DockerProvider, E2BProvider, SqlStore, Workspace, type RunContext, type Sandbox, type SandboxProvider } from '@pgege/kaboo-workspace/server';
import { syncSkills } from '@pgege/kaboo-workspace/skills';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { parse as parseYaml } from 'yaml';
import { FILES_INDEX, FILES_INDEX_JSON, filesIndex } from './chat-files';
import { CommerceClient } from './commerce.client';
import { config } from './config';
import { createHash } from 'node:crypto';
import { Database } from './database';
import { DesignsService } from './designs/designs.service';
import { packTar } from './designs/storefront/tar';
import { logLine } from './logging';
import { SkillsClient } from './skills.client';
import { TasksService } from './tasks/tasks.service';

/** Where the generated manifest goes in each computer (the toolkit reads KABOO_WORKSPACE_MANIFEST). */
const MANIFEST_PATH = '/home/agent/.kaboo-workspace/manifest.json';
const MANIFEST_HASH_PATH = '/home/agent/.kaboo-workspace/manifest.sha256';
/** Read by every command's login shell: the store's settings for building designs. */
const BASH_PROFILE = '/home/agent/.bash_profile';
/** The storefront template's files, as new designs start from them. */
const TEMPLATE_FOLDER = '/opt/kaboo/template';
/** Where skills are synced; the image links /skills to it (the sync needs to own the folder's parent). */
const SKILLS_FOLDER = '/opt/kaboo/skills';
/** The merchant assistant's computers get the merchant skills. */
const AUDIENCE = 'merchant';
/** The longest side of a picture the assistant views: the size the model works at, and what its memory keeps. */
const PICTURE_SIDE = 1568;

/**
 * Every picture `view` shows the assistant, at most PICTURE_SIDE on its longest side, as WebP (transparency kept): about
 * 100 to 300 KB instead of up to several MB, since the assistant's memory keeps recent pictures for later turns.
 */
async function resizePicture(bytes: Buffer, mimeType: string): Promise<{ bytes: Buffer; mimeType: string }> {
  if (mimeType === 'image/gif') return { bytes, mimeType };
  const resized = await sharp(bytes).rotate().resize({ width: PICTURE_SIDE, height: PICTURE_SIDE, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
  return { bytes: resized, mimeType: 'image/webp' };
}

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
    private background: TasksService,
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
      // `tasks start` and `tasks` in the computer reach this service here.
      tasks: this.background.tasks,
      service: config.computerServiceUrl,
      onWarning: message => logLine('warn', { context: 'computers', message }),
      manifestPath: MANIFEST_PATH,
      prepare: (sandbox, context) => this.prepare(sandbox, context),
      refresh: (sandbox, context) => this.refresh(sandbox, context),
      onSkillsRead: (skills, context) => this.skillsRead(skills, context),
      resizePicture,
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
    // Ends that weren't delivered before a restart are delivered now, and interrupted push checks run again.
    await this.background.recover(task => {
      const subject = task.subject;
      return async () => {
        const push = await this.designs.acceptedPush(subject);
        if (!push) return { status: 'couldnt', summary: 'The draft was closed or merged before its checks could run again.' };
        return this.designs.checkPush(push);
      };
    });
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

  /** A new computer: the manifest, the skills, the store's build settings and the context file. */
  private async prepare(sandbox: Sandbox, context: RunContext): Promise<void> {
    await this.refresh(sandbox, context);
    await sandbox.writeFile('/home/agent/CONTEXT.md', CONTEXT);
    // The current storefront template (unbranded), read-only, for bringing template updates into a design with git.
    // One archive, one write: the files one by one cost a round trip each.
    await sandbox.writeFile('/tmp/template.tgz', packTar(Object.entries(await this.designs.starterFiles(null))));
    await sandbox.exec(`mkdir -p ${TEMPLATE_FOLDER} && tar -xzf /tmp/template.tgz -C ${TEMPLATE_FOLDER} && rm /tmp/template.tgz && chmod -R a-w ${TEMPLATE_FOLDER}`);
  }

  /**
   * Every command runs in a login shell, which reads ~/.bash_profile: it carries the store's settings for
   * `npm run build`, so a design builds in the computer with the store's catalog as its preview does (without them the
   * build can't reach the store and fails). Written when missing or changed (the store's name or address can change).
   */
  private async storeSettings(sandbox: Sandbox, context: RunContext): Promise<void> {
    const env = await this.designs.storefronts.computerEnv(context.chat.split(':')[0]);
    const exports = Object.entries(env).map(([name, value]) => `export ${name}=${shellQuote(value)}`);
    const profile = `[ -f ~/.profile ] && . ~/.profile\n# The store's settings for building designs here (written by EndofSzn).\n${exports.join('\n')}\n`;
    if ((await sandbox.readFile(BASH_PROFILE))?.toString() !== profile) await sandbox.writeFile(BASH_PROFILE, profile);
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

  /**
   * The chat's file list in ~/files (index.md and index.json), from commerce: every file the chat has, when it came and
   * with which message, whether it's in the store. A new computer for an old chat gets it too. A failure is logged; the
   * command still runs (eos files list answers the same).
   */
  private async chatFiles(sandbox: Sandbox, context: RunContext): Promise<void> {
    const conversation = context.chat.slice(context.chat.indexOf(':') + 1);
    try {
      const { markdown, json } = filesIndex(await this.commerce.chatFiles(conversation));
      if ((await sandbox.readFile(FILES_INDEX_JSON))?.toString() === json) return;
      await sandbox.writeFile(FILES_INDEX, markdown);
      await sandbox.writeFile(FILES_INDEX_JSON, json);
    } catch (error) {
      logLine('warn', { context: 'computers', message: `Writing the chat's file list failed: ${String(error)}` });
    }
  }

  /** Before every command: the current eos, skills, store settings and the chat's file list (each rewritten only when it changed). */
  private async refresh(sandbox: Sandbox, context: RunContext): Promise<void> {
    await Promise.all([this.storeSettings(sandbox, context), this.chatFiles(sandbox, context)]);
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

/** A value as one single-quoted shell word. */
const shellQuote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;

export const CONTEXT = `# Your computer

You're working for a merchant in their EndofSzn store, as them, with their permissions. This computer is yours for
this chat: what you put in ~/work stays between commands and turns.

- Your earlier turns' command outputs are hidden from you later. Keep ~/work/NOTES.md: what the person asked, the design
  and change request you're on, files you read and what they said, decisions. Read it first in each new turn
  (\`cat ~/work/NOTES.md\`), and reuse what's in ~/work (a design already cloned: \`git fetch\` instead of cloning again).
- Long work runs in the background: \`tasks start --label "<what>" -- <command>\` prints \`task <n> started\` at once
  (\`tasks start --label "Installing packages" -- npm ci\`). A \`git push\` to a draft starts its checks and preview the same
  way. You never wait for a task: when it ends, its result starts your next turn by itself ("Background results …"), so
  tell the person what's running and end your turn, or carry on with other work. No sleeping, polling or waiting loops.
  \`tasks\` lists this chat's tasks, \`tasks output <n>\` prints what one printed (pipe it: \`tasks output 4 | grep -i error\`),
  \`tasks stop <n>\` stops one. Each turn is told which tasks are still running. If a command's call times out or
  drops, the command keeps running as a task: run \`tasks\` before running it again (a second \`git push\` or \`npm ci\`
  only repeats the work).

- \`eos\`: the store's command-line tool, one command for every operation. \`eos\` lists the groups, \`eos search <words>\`
  finds a command, \`eos <group> <verb> --help\` shows its flags and examples. Tables by default; \`--jsonl\` prints one item
  per line (best for \`jq\`), \`--json\` the whole answer (a list's \`{ "items": […], "totalItems": n }\`); \`--fields "a b"\` to
  choose; \`--all\` for every page; \`-q\` for ids or paths only; true/false flags take a value (\`--full-page true\`) when
  another flag follows; \`--from <file>\` fills a list
  argument from JSON Lines, a JSON array or CSV, for many changes in one call. Object flags take JSON
  (\`--input '{"id":"12","price":4500}'\`). There is no raw GraphQL: to combine things, choose nested fields with
  \`--fields "name variants { sku price }"\`, or run several commands and join their \`--json\` output with \`jq\`.
- \`/skills/<name>/SKILL.md\`: how to do each kind of task. Read the one that covers your task before starting.
- \`~/files/\`: the chat's files. The files a message comes with are listed with it; \`~/files/index.md\` lists every file
  the chat has, however long ago it came (id, name, type, when, with which message, whether it's in the store). Download
  one with \`eos files get --id <id>\` (into ~/files), then read it here (\`view\`, pandas, pdfplumber). Files stay in the chat
  for as long as it exists; a file added to the store is also a store asset, reachable from any chat (\`eos assets list\`).
- \`~/work/\`: everything you make. \`eos files add --file <path>\` puts a file in the chat for the person;
  \`eos files promote --id <id>\` adds a chat picture to the store (it asks the person).
- \`view <picture>\`: the only way to see a picture (\`eos … -q | view\` for pictures a command saves). Make a picture and
  view it in the same command (\`convert … sheet.jpg && view sheet.jpg\`). PDFs: render pages with \`pdftoppm -png -r 80\`,
  then view them. ImageMagick is \`convert\`/\`montage\` (shrink photos first, \`-resize 400x\`); Python has pandas,
  openpyxl, pdfplumber and Pillow.
- A command that changes the store asks the person once, for the whole command, before it runs. Look things up and
  compute first, then apply the changes in one command. A change written so it can't be read beforehand (a variable
  as the command name, a call built inside a script) is refused.
- Storefront designs are git repositories. \`eos designs list\` shows them with their \`gitUrl\`; \`git clone <gitUrl> ~/work/<name>\`
  (git signs in for you). \`eos change-requests list --artifact-id <id> --status open\` shows the open change requests
  with the version each started from and whether it has work yet. Work on a change request: \`eos change-requests open
  --artifact-id <id> --title "<what>"\`, then \`git checkout <its branch>\`, edit, \`npm ci\` once, \`npm run typecheck\` to
  check, commit and \`git push\`: it returns at once and the server checks the push in the background (task <n>: the type
  check, a production build that renders pages from the store, and the preview). Its result starts your next turn with
  each check and the preview's address, or why it didn't build. Then look at it with
  \`eos designs screenshot --artifact-id <id> --revision cr/<n> --device phone -q | view\` (and desktop; also tablet, laptop,
  wide, or any \`--width\`/\`--height\`; any revision, v<n> or cr/<n>). The current storefront template is in /opt/kaboo/template (read-only), for template updates. Merging (\`eos change-requests merge\`) makes the next version; publishing (\`eos designs publish\`) is
  separate and asks the person. Pictures never go in a design: they're store files, used through the kit's Picture.
- Long output is trimmed for you; all of it is in ~/work/.last-output.
`;
