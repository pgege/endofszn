import { Link } from 'react-router';

export function AnnouncementBar() {
  return (
    <div className="bg-highlight text-sm text-white">
      <p className="site flex flex-wrap items-center justify-center gap-x-3 gap-y-1 py-2 text-center">
        <span>New arrivals every Friday</span>
        <Link to="/collections/all" className="font-medium underline underline-offset-4">
          Shop now
        </Link>
      </p>
    </div>
  );
}
