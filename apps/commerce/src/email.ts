import { Injector, RequestContext } from '@vendure/core';
import { FileBasedTemplateLoader, LoadTemplateInput, TemplateLoader } from '@vendure/email-plugin';
import { existsSync } from 'node:fs';
import path from 'node:path';

const vendureTemplates = path.join(path.dirname(require.resolve('@vendure/email-plugin/package.json')), 'templates');
const endofsznTemplates = path.join(__dirname, '../email-templates');

export class EmailTemplateLoader implements TemplateLoader {
    private readonly vendure = new FileBasedTemplateLoader(vendureTemplates);
    private readonly endofszn = new FileBasedTemplateLoader(endofsznTemplates);

    loadTemplate(injector: Injector, ctx: RequestContext, input: LoadTemplateInput): Promise<string> {
        const loader = existsSync(path.join(endofsznTemplates, input.type)) ? this.endofszn : this.vendure;
        return loader.loadTemplate(injector, ctx, input);
    }

    loadPartials() {
        return this.vendure.loadPartials();
    }
}
