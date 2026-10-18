import { Picture } from '@endofszn/storefront-kit';
import { Link } from 'react-router';

export function HeroFullBleed() {
  return (
    <section className="bg-inverse relative isolate flex min-h-[80svh] items-end overflow-hidden">
      <Picture src="" alt="" priority sizes="100vw" className="absolute inset-0 -z-10 h-full w-full object-cover" />
      <div className="absolute inset-0 -z-10 bg-gradient-to-t from-black/70 via-black/20 to-transparent" />
      <div className="site pb-16 text-white md:pb-24">
        <p className="text-sm font-medium tracking-widest uppercase">New season</p>
        <h1 className="text-display mt-3 max-w-4xl">Made in small runs</h1>
        <Link to="/collections/all" className="mt-8 inline-flex rounded-full bg-white px-7 py-3 text-sm font-medium text-black">
          Shop new arrivals
        </Link>
      </div>
    </section>
  );
}
