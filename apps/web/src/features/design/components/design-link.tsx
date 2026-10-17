import { ComponentProps } from 'react'
import { Link } from 'react-router-dom'

export function DesignLink({ href, ...props }: ComponentProps<'a'> & { href: string }) {
  if (href.startsWith('/')) {
    return <Link to={href} {...props} />
  }
  if (href.startsWith('mailto:')) {
    return <a href={href} {...props} />
  }
  return <a href={href} target="_blank" rel="noopener noreferrer" {...props} />
}
