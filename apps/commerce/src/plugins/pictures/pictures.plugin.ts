import { OnApplicationBootstrap } from '@nestjs/common';
import { Logger, PluginCommonModule, VendurePlugin } from '@vendure/core';
import { AssistantPlugin } from '../assistant/assistant.plugin';
import { pictureAdminApiExtensions } from './api/api-extensions';
import { AssetPictureResolver, PictureResolver } from './api/picture.resolver';
import { PictureRouter } from './providers/router';
import { PictureService } from './services/picture.service';

@VendurePlugin({
    imports: [PluginCommonModule, AssistantPlugin],
    providers: [PictureRouter, PictureService],
    exports: [PictureService],
    adminApiExtensions: { schema: pictureAdminApiExtensions, resolvers: [PictureResolver, AssetPictureResolver] },
    compatibility: '^3.8.0',
})
export class PicturesPlugin implements OnApplicationBootstrap {
    constructor(private router: PictureRouter) {}

    onApplicationBootstrap() {
        Logger.info(`Picture providers by job: ${this.router.describe()}`, 'PicturesPlugin');
    }
}
