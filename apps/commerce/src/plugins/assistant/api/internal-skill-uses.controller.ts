import { BadRequestException, Body, Controller, Headers, HttpCode, Post, UnauthorizedException } from '@nestjs/common';
import { matchesInternalKey } from '../internal-key';
import { AssistantSkillUseService, SKILL_AUDIENCES, SkillAudience } from '../services/assistant-skill-use.service';

interface SkillUseBody {
    session?: unknown;
    skill?: unknown;
    title?: unknown;
    audiences?: unknown;
    turnId?: unknown;
    runId?: unknown;
}

const text = (value: unknown, max: number) => (typeof value === 'string' && value && value.length <= max ? value : undefined);
const isAudience = (value: unknown): value is SkillAudience => SKILL_AUDIENCES.includes(value as SkillAudience);

@Controller('internal/assistant-skill-uses')
export class InternalSkillUsesController {
    constructor(private uses: AssistantSkillUseService) {}

    @Post()
    @HttpCode(200)
    record(@Headers('x-internal-key') key: string | undefined, @Body() body: SkillUseBody) {
        if (!matchesInternalKey(key)) {
            throw new UnauthorizedException('Unknown caller');
        }
        const session = text(body.session, 512);
        const skill = text(body.skill, 100);
        const title = text(body.title, 200);
        const audiences = Array.isArray(body.audiences) ? body.audiences.filter(isAudience) : [];
        if (!session || !skill || !title || !audiences.length) {
            throw new BadRequestException('session, skill, title and audiences are required');
        }
        return this.uses.record({ session, skill, title, audiences, turnId: text(body.turnId, 128), runId: text(body.runId, 128) });
    }
}
