import { Picture } from '@endofszn/storefront-kit';
import { Link } from 'react-router';

export function HeroSplit() {
  return (
    <section className="site grid items-center gap-10 py-12 md:grid-cols-2 md:py-20">
      <div>
        <p className="text-highlight text-sm font-semibold tracking-wide uppercase">New season</p>
        <h1 className="mt-3 text-5xl tracking-tight md:text-6xl">Made in small runs</h1>
        <p className="text-muted-foreground mt-5 max-w-md text-lg">Heavyweight basics, cut and sewn close to home.</p>
        <Link
          to="/collections/all"
          className="bg-primary text-primary-foreground mt-8 inline-flex rounded-md px-6 py-3 text-sm font-medium"
        >
          Shop new arrivals
        </Link>
      </div>
      <Picture
        src=""
        alt=""
        priority
        aspect={4 / 5}
        sizes="(min-width: 768px) 50vw, 100vw"
        className="bg-muted aspect-[4/5] w-full rounded-xl object-cover"
      />
    </section>
  );
}
