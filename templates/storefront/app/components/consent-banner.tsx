import { getKitConfig, useConsent } from '@endofszn/storefront-kit';
import { Button } from './ui/button';

export function ConsentBanner() {
  const { choose } = useConsent();
  const storeName = getKitConfig().storeName || 'This store';
  return (
    <div
      role="region"
      aria-label="Privacy choices"
      className="bg-background fixed inset-x-0 bottom-0 z-50 border-t shadow-lg sm:inset-x-auto sm:right-4 sm:bottom-4 sm:max-w-sm sm:rounded-lg sm:border"
    >
      <div className="space-y-3 p-4">
        <p className="text-sm text-pretty">
          {storeName} would like to count visits with its own analytics, to learn which pages help shoppers. No ads, nothing shared with
          other sites, and you can change your mind under Privacy choices.
        </p>
        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" onClick={() => choose('denied')}>
            Decline
          </Button>
          <Button variant="outline" className="flex-1" onClick={() => choose('granted')}>
            Allow
          </Button>
        </div>
      </div>
    </div>
  );
}
