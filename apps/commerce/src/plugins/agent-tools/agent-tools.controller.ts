import { Controller, UseGuards } from '@nestjs/common';
import { Tool, ToolInput, ToolInputOf } from '@endofszn/service-kit';
import { RequestContext } from '@vendure/core';
import { ShopperCtx, ShopperSessionGuard } from './shopper-session.guard';
import { ShopperToolsService } from './shopper-tools.service';
import {
    addToCart,
    getCart,
    getOrder,
    getProduct,
    listCollections,
    listOrders,
    searchProducts,
    updateCartLine,
} from './tools';

/** Phase 1 shopper tools, exposed by the gateway as `commerce___<name>`. */
@Controller('api/agent')
@UseGuards(ShopperSessionGuard)
export class AgentToolsController {
    constructor(private tools: ShopperToolsService) {}

    @Tool(searchProducts)
    searchProducts(@ShopperCtx() ctx: RequestContext, @ToolInput(searchProducts) input: ToolInputOf<typeof searchProducts>) {
        return this.tools.searchProducts(ctx, input);
    }

    @Tool(getProduct)
    getProduct(@ShopperCtx() ctx: RequestContext, @ToolInput(getProduct) input: ToolInputOf<typeof getProduct>) {
        return this.tools.getProduct(ctx, input);
    }

    @Tool(listCollections)
    listCollections(@ShopperCtx() ctx: RequestContext) {
        return this.tools.listCollections(ctx);
    }

    @Tool(getCart)
    getCart(@ShopperCtx() ctx: RequestContext) {
        return this.tools.getCart(ctx);
    }

    @Tool(addToCart)
    addToCart(@ShopperCtx() ctx: RequestContext, @ToolInput(addToCart) input: ToolInputOf<typeof addToCart>) {
        return this.tools.addToCart(ctx, input);
    }

    @Tool(updateCartLine)
    updateCartLine(@ShopperCtx() ctx: RequestContext, @ToolInput(updateCartLine) input: ToolInputOf<typeof updateCartLine>) {
        return this.tools.updateCartLine(ctx, input);
    }

    @Tool(listOrders)
    listOrders(@ShopperCtx() ctx: RequestContext, @ToolInput(listOrders) input: ToolInputOf<typeof listOrders>) {
        return this.tools.listOrders(ctx, input);
    }

    @Tool(getOrder)
    getOrder(@ShopperCtx() ctx: RequestContext, @ToolInput(getOrder) input: ToolInputOf<typeof getOrder>) {
        return this.tools.getOrder(ctx, input);
    }
}
