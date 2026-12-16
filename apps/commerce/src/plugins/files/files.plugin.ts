import { OnApplicationBootstrap } from '@nestjs/common';
import { Logger, PluginCommonModule, VendurePlugin } from '@vendure/core';
import { AssistantPlugin } from '../assistant/assistant.plugin';
import { filesAdminApiExtensions } from './api/api-extensions';
import { FilesResolver } from './api/files.resolver';
import { FilesRun } from './entities/files-run.entity';
import { FilesSession } from './entities/files-session.entity';
import { SandboxRouter } from './providers/router';
import { FilesSandboxService } from './services/files-sandbox.service';

/**
 * The chat's files sandbox (files_run): the assistants work with attachments of any size and kind by running shell and
 * Python in a sandbox behind a port chosen by env (FILES_SANDBOX_PROVIDER), instead of readers built per format.
 */
@VendurePlugin({
    imports: [PluginCommonModule, AssistantPlugin],
    entities: [FilesSession, FilesRun],
    providers: [SandboxRouter, FilesSandboxService],
    exports: [FilesSandboxService],
    adminApiExtensions: { schema: filesAdminApiExtensions, resolvers: [FilesResolver] },
    compatibility: '^3.8.0',
})
export class FilesPlugin implements OnApplicationBootstrap {
    constructor(private router: SandboxRouter) {}

    onApplicationBootstrap() {
        Logger.info(`Files sandbox: ${this.router.sandbox()?.name ?? 'none'}`, 'FilesPlugin');
    }
}
