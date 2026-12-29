import { Controller, Get, Headers, NotFoundException, Param, Query, UnauthorizedException } from '@nestjs/common';
import { SkillLibrary } from '@pgege/kaboo-workspace/skills';
import { timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { isAudience } from '../recipes/recipe-library';

/**
 * Skills for the other services, behind the shared internal key: commerce serves them as GraphQL (so the agents' tool
 * has `skills list|get`), and the workspace service copies an audience's skills into each computer.
 */
@Controller('internal/skills')
export class InternalSkillsController {
  private readonly library = SkillLibrary.load(path.resolve(process.env.SKILLS_DIR ?? 'skills'));

  @Get()
  list(@Headers('x-internal-key') key: string | undefined, @Query('audience') audience?: string, @Query('search') search?: string) {
    this.check(key, audience);
    const skills = search?.trim() ? this.library.search(search, audience) : this.library.for(audience);
    return skills.map(skill => ({ name: skill.name, description: skill.description, title: skill.metadata.title ?? skill.name, audiences: skill.audiences, body: skill.body, files: skill.files }));
  }

  /** Everything an audience's computer gets: every file of its skills, and a version that changes when they do. */
  @Get('bundle/:audience')
  bundle(@Headers('x-internal-key') key: string | undefined, @Param('audience') audience: string) {
    this.check(key, audience);
    const { files, version } = this.library.bundle(audience);
    return { version, files: files.map(file => ({ path: file.path, data: file.data.toString('base64') })) };
  }

  @Get(':name')
  one(@Headers('x-internal-key') key: string | undefined, @Param('name') name: string, @Query('audience') audience?: string) {
    this.check(key, audience);
    const skill = this.library.get(name, audience);
    if (!skill) throw new NotFoundException(`No skill "${name}"`);
    return { name: skill.name, description: skill.description, title: skill.metadata.title ?? skill.name, audiences: skill.audiences, body: skill.body, files: skill.files };
  }

  private check(key: string | undefined, audience: string | undefined): void {
    const expected = process.env.COMMERCE_INTERNAL_KEY ?? '';
    const given = Buffer.from(key ?? '');
    if (!expected || given.length !== expected.length || !timingSafeEqual(given, Buffer.from(expected))) throw new UnauthorizedException('Unknown caller');
    if (audience !== undefined && !isAudience(audience)) throw new NotFoundException(`No audience "${audience}"`);
  }
}
