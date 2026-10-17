import { useDesign } from '@/features/design/api'
import { DesignSections } from '@/features/design/components/design-sections'

export default function HomePage() {
  const { design } = useDesign()
  return <DesignSections sections={design.templates.home.sections} area="home" titled />
}
