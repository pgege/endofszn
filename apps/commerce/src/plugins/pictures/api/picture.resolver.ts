import { Args, Mutation, Parent, Query, ResolveField, Resolver } from '@nestjs/graphql';
import { Allow, Asset, Ctx, Permission, RequestContext } from '@vendure/core';
import { EditPictureInput, GeneratePictureInput, PictureService } from '../services/picture.service';

@Resolver()
export class PictureResolver {
    constructor(private pictures: PictureService) {}

    @Query()
    @Allow(Permission.ReadAsset)
    pictureAbilities() {
        return this.pictures.abilities();
    }

    @Mutation()
    @Allow(Permission.CreateAsset)
    generatePicture(@Ctx() ctx: RequestContext, @Args() args: GeneratePictureInput) {
        return this.pictures.generate(ctx, args);
    }

    @Mutation()
    @Allow(Permission.CreateAsset)
    editPicture(@Ctx() ctx: RequestContext, @Args() args: EditPictureInput) {
        return this.pictures.edit(ctx, args);
    }
}

@Resolver('Asset')
export class AssetPictureResolver {
    constructor(private pictures: PictureService) {}

    @ResolveField()
    picture(@Ctx() ctx: RequestContext, @Parent() asset: Asset) {
        return this.pictures.copyOfAsset(ctx, asset);
    }
}
