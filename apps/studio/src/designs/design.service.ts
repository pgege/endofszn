import type { Actor, DesignFlag, Design as DesignView } from '@endofszn/studio-contract';
import { Injectable, NotFoundException } from '@nestjs/common';
import type { Design, Draft } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { VersionStore } from '../versions/version-store.service';

export interface DesignWithDraft {
  design: Design;
  draft: Draft;
}

@Injectable()
export class DesignService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly versions: VersionStore,
  ) {}

  async create(input: { store: string; name: string; actor: Actor; files: Map<string, Buffer>; templateVersion: string; kitVersion: string; message: string }): Promise<DesignView> {
    const tree = await this.versions.storeFiles(input.store, input.files);
    const design = await this.prisma.$transaction(async tx => {
      const created = await tx.design.create({ data: { store: input.store, name: input.name, templateVersion: input.templateVersion, kitVersion: input.kitVersion } });
      await tx.draft.create({ data: { designId: created.id, tree, headVersion: 1 } });
      await tx.version.create({ data: { designId: created.id, number: 1, tree, message: input.message, author: input.actor } });
      return created;
    });
    return this.view(design.id, input.store);
  }

  async get(id: string, store: string): Promise<DesignWithDraft> {
    const design = await this.prisma.design.findFirst({ where: { id, store } });
    if (!design) throw new NotFoundException('There is no such design in this store.');
    const draft = await this.prisma.draft.findUniqueOrThrow({ where: { designId_ref: { designId: id, ref: 'main' } } });
    return { design, draft };
  }

  async list(store: string, includeArchived = false): Promise<DesignView[]> {
    const designs = await this.prisma.design.findMany({
      where: { store, ...(includeArchived ? {} : { status: 'active' }) },
      orderBy: { updatedAt: 'desc' },
      include: { drafts: { where: { ref: 'main' } } },
    });
    return designs.map(design => this.toView(design, design.drafts[0]));
  }

  async view(id: string, store: string): Promise<DesignView> {
    const { design, draft } = await this.get(id, store);
    return this.toView(design, draft);
  }

  async update(id: string, store: string, changes: { name?: string; status?: 'active' | 'archived'; templateVersion?: string; kitVersion?: string }): Promise<DesignView> {
    await this.get(id, store);
    await this.prisma.design.update({ where: { id }, data: changes });
    return this.view(id, store);
  }

  async touch(designId: string): Promise<void> {
    await this.prisma.design.update({ where: { id: designId }, data: { updatedAt: new Date() } });
  }

  toView(design: Design, draft: Draft | undefined): DesignView {
    return {
      id: design.id,
      store: design.store,
      name: design.name,
      status: design.status as 'active' | 'archived',
      draftTree: draft?.tree ?? '',
      headVersion: draft?.headVersion ?? null,
      templateVersion: design.templateVersion,
      kitVersion: design.kitVersion,
      flags: (design.flags as DesignFlag[] | null) ?? [],
      createdAt: design.createdAt.toISOString(),
      updatedAt: design.updatedAt.toISOString(),
    };
  }
}
