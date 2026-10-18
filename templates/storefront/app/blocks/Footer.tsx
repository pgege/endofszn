import { getKitConfig, Text, useContent, usePrivacyChoices } from '@endofszn/storefront-kit';
import { Link } from 'react-router';

export function Footer() {
  const { footer, pages } = useContent();
  const privacy = usePrivacyChoices();
  const storeName = getKitConfig().storeName || 'Store';
  const links = [...footer.links, ...pages.items.map(page => ({ label: page.title, to: `/pages/${page.slug}` }))];
  return (
    <footer className="mt-16 border-t">
      <div className="site grid gap-8 py-12 md:grid-cols-[2fr_1fr]">
        <div>
          <p className="font-display text-lg font-semibold">{storeName}</p>
          {footer.about ? <Text field="footer.about" as="p" className="text-muted-foreground mt-3 max-w-md text-sm" /> : null}
        </div>
        <nav aria-label="Footer">
          <ul className="grid gap-2 text-sm">
            {links.map(item => (
              <li key={item.to}>
                <Link to={item.to} className="text-muted-foreground hover:text-foreground">
                  {item.label}
                </Link>
              </li>
            ))}
            {privacy.available ? (
              <li>
                <button type="button" onClick={privacy.reopen} className="text-muted-foreground hover:text-foreground">
                  Privacy choices
                </button>
              </li>
            ) : null}
          </ul>
        </nav>
      </div>
      <p className="site text-muted-foreground pb-8 text-xs">
        © {new Date().getFullYear()} {storeName}
      </p>
    </footer>
  );
}
