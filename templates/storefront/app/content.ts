import { defineContent, image, link, list, longText, text, toggle } from '@endofszn/storefront-kit';

export const content = defineContent({
  site: {
    logo: image({ alt: 'Store logo', label: 'Logo' }),
    description: text({ default: 'Independent goods, made in small runs.', max: 160, label: 'Description for search results' }),
  },
  announcement: {
    show: toggle({ default: false, label: 'Show the announcement bar' }),
    text: text({ default: 'New arrivals every Friday', max: 90 }),
    link: link({ label: 'Shop now', to: '/collections/new-arrivals' }),
  },
  navigation: {
    links: list(
      { label: text({ max: 24 }), to: text() },
      { default: [{ label: 'Shop', to: '/collections/all' }], max: 6, label: 'Menu links' },
    ),
  },
  hero: {
    eyebrow: text({ default: 'New season', max: 40 }),
    headline: text({ default: 'Made in small runs', max: 60 }),
    body: longText({ default: 'Heavyweight basics, cut and sewn close to home.', max: 220 }),
    image: image({ alt: '' }),
    button: link({ label: 'Shop new arrivals', to: '/collections/new-arrivals' }),
  },
  featured: {
    heading: text({ default: 'New arrivals', max: 40 }),
  },
  collections: {
    heading: text({ default: 'Shop by collection', max: 40 }),
  },
  story: {
    show: toggle({ default: false }),
    heading: text({ default: 'Our story', max: 60 }),
    body: longText({ default: '', max: 800 }),
    image: image({ alt: '' }),
  },
  lookbook: {
    heading: text({ default: 'Lookbook', max: 40 }),
    items: list({ image: image(), caption: text({ max: 80 }) }, { max: 6 }),
  },
  reviews: {
    heading: text({ default: 'What shoppers say', max: 40 }),
    items: list({ quote: longText({ max: 400 }), name: text({ max: 40 }) }, { max: 6 }),
  },
  faq: {
    heading: text({ default: 'Questions', max: 40 }),
    items: list({ question: text({ max: 120 }), answer: longText({ max: 800 }) }, { max: 12 }),
  },
  footer: {
    about: longText({ default: '', max: 300 }),
    links: list({ label: text({ max: 30 }), to: text() }, { max: 8 }),
  },
  pages: {
    items: list({ slug: text({ max: 60 }), title: text({ max: 80 }), body: longText({ max: 8000 }) }, { max: 20, label: 'Pages' }),
  },
});

declare module '@endofszn/storefront-kit' {
  interface Register {
    content: typeof content;
  }
}
