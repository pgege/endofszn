import { richTextSettings, SectionOf } from '@endofszn/storefront-design'
import { cn } from '@/lib/utils'

export const schema = richTextSettings

export function RichTextSection({ section, title }: { section: SectionOf<'rich-text'>; title: boolean }) {
  const { heading, text, align } = section.settings
  const Heading = title ? 'h1' : 'h2'
  const paragraphs = text.split(/\n\s*\n/).map(paragraph => paragraph.trim()).filter(Boolean)

  return (
    <div className={cn('mx-auto max-w-2xl space-y-4', align === 'center' && 'text-center')}>
      {heading && <Heading className="text-2xl font-semibold tracking-tight">{heading}</Heading>}
      {paragraphs.map((paragraph, index) => (
        <p key={index} className="text-muted-foreground leading-relaxed whitespace-pre-line text-pretty">
          {paragraph}
        </p>
      ))}
    </div>
  )
}
