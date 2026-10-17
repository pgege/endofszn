import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_DESIGN, designChanges, designJsonSchema, designRefs, parseDesign, readableOn, sectionJsonSchemas } from '../dist/index.js';

const withHome = sections => ({ ...DEFAULT_DESIGN, templates: { ...DEFAULT_DESIGN.templates, home: { sections } } });

test('the default design is valid and shows the catalog', () => {
    const { design, errors } = parseDesign(DEFAULT_DESIGN);
    assert.deepEqual(errors, []);
    assert.equal(design.templates.home.sections[0].type, 'catalog');
});

test('links go to a store page, an https address or an email address', () => {
    const withFooterLink = link => ({ ...DEFAULT_DESIGN, footer: { ...DEFAULT_DESIGN.footer, links: [{ label: 'Contact', link }] } });
    for (const link of ['/pages/contact', 'https://instagram.com/store', 'mailto:hello@example.com']) {
        assert.deepEqual(parseDesign(withFooterLink(link)).errors, [], link);
    }
    for (const link of ['javascript:alert(1)', '//evil.example', 'http://example.com', 'mailto:hello@example.com?bcc=x@example.com', 'mailto:nobody']) {
        assert.match(parseDesign(withFooterLink(link)).errors[0] ?? '', /mailto: with an email address/, link);
    }
});

test('unknown sections, unknown keys and bad values are named', () => {
    assert.match(parseDesign(withHome([{ id: 'x', type: 'carousel', settings: {} }])).errors[0], /templates\.home\.sections\[0\].*section type from the library/);
    assert.match(parseDesign(withHome([{ id: 'hero', type: 'hero', settings: { heading: 'Hi', buttonUrl: '/x' } }])).errors[0], /buttonUrl/);
    assert.match(parseDesign(withHome([{ id: 'hero', type: 'hero', settings: { heading: 'Hi', buttonLabel: 'Shop' } }])).errors[0], /both a label and a link/);
    assert.match(parseDesign(withHome([])).errors[0], /at least one section/);
    const twice = withHome([
        { id: 'a', type: 'rich-text', settings: { text: 'One' } },
        { id: 'a', type: 'rich-text', settings: { text: 'Two' } },
    ]);
    assert.match(parseDesign(twice).errors[0], /used twice/);
});

test('colours need readable contrast', () => {
    const tokens = { color: { primary: { $value: '#EA580C' }, background: { $value: '#FFFFFF' }, text: { $value: '#DDDDDD' } } };
    assert.match(parseDesign({ ...DEFAULT_DESIGN, tokens }).errors[0], /contrast of at least 4\.5:1/);
    assert.equal(readableOn('#1E3A8A'), '#ffffff');
    assert.equal(readableOn('#FDE047'), '#0a0a0a');
});

test('references and changes are found', () => {
    const before = DEFAULT_DESIGN;
    const { design: after } = parseDesign(
        withHome([
            { id: 'hero', type: 'hero', settings: { heading: 'New season', image: 'asset:12', buttonLabel: 'Shop', buttonLink: '/collections/new' } },
            { id: 'picks', type: 'featured-collection', settings: { collection: 'collection:7' } },
        ]),
    );
    assert.deepEqual(designRefs(after), { asset: ['12'], collection: ['7'], product: [] });
    assert.deepEqual(designChanges(before, after), ['Home page: added Hero “New season”', 'Home page: added Featured collection', 'Home page: removed Catalog']);
    assert.deepEqual(designChanges(after, after), []);
});

test('the schemas are exported for the assistants', () => {
    assert.equal(designJsonSchema().type, 'object');
    assert.deepEqual(
        sectionJsonSchemas().map(section => section.type),
        ['hero', 'featured-collection', 'collection-list', 'image-with-text', 'rich-text', 'catalog'],
    );
});
