import { ContentLink, Text, useContent } from '@endofszn/storefront-kit';

export function AnnouncementBar() {
  const { announcement } = useContent();
  if (!announcement.show) return null;
  return (
    <div className="bg-highlight text-sm text-white">
      <p className="site flex flex-wrap items-center justify-center gap-x-3 gap-y-1 py-2 text-center">
        <Text field="announcement.text" />
        <ContentLink field="announcement.link" className="font-medium underline underline-offset-4" />
      </p>
    </div>
  );
}
