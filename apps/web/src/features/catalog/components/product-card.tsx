import { Shirt } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'

export type ProductCardProps = {
  href: string
  name: string
  price: string
  image?: string | null
  inStock?: boolean
  compact?: boolean
}

export function ProductImage({ src, alt, className }: { src?: string | null; alt: string; className?: string }) {
  return (
    <div className={cn('bg-muted flex items-center justify-center overflow-hidden rounded-md', className)}>
      {src ? (
        <img src={src} alt={alt} className="h-full w-full object-cover" loading="lazy" />
      ) : (
        <Shirt className="text-muted-foreground/50 size-1/3" aria-hidden />
      )}
    </div>
  )
}

export function ProductCard({ href, name, price, image, inStock = true, compact = false }: ProductCardProps) {
  return (
    <Link to={href} className="group flex flex-col gap-2">
      <div className="relative">
        <ProductImage
          src={image}
          alt={name}
          className={cn('aspect-square w-full transition-opacity group-hover:opacity-90', compact && 'aspect-[4/3]')}
        />
        {!inStock && (
          <Badge variant="secondary" className="absolute left-2 top-2">
            Sold out
          </Badge>
        )}
      </div>
      <div className="flex flex-col">
        <span className={cn('font-medium leading-tight group-hover:underline', compact && 'text-sm')}>{name}</span>
        <span className="text-muted-foreground text-sm">{price}</span>
      </div>
    </Link>
  )
}
