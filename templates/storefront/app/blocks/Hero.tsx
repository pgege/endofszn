import { Link } from 'react-router';

export function Hero() {
  return (
    <section className="bg-inverse text-inverse-foreground">
      <div className="site py-24 md:py-32">
        <p className="text-sm font-medium tracking-widest uppercase opacity-70">New season</p>
        <h1 className="mt-4 max-w-4xl text-4xl tracking-tight md:text-6xl">Made in small runs</h1>
        <p className="mt-6 max-w-xl text-lg opacity-80">Heavyweight basics, cut and sewn close to home.</p>
        <Link
          to="/collections/all"
          className="bg-inverse-foreground text-inverse mt-10 inline-flex rounded-md px-6 py-3 text-sm font-medium"
        >
          Shop new arrivals
        </Link>
      </div>
    </section>
  );
}
