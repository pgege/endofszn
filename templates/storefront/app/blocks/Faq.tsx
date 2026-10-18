import { Text, useContent } from '@endofszn/storefront-kit';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '../components/ui/accordion';

export function Faq() {
  const { faq } = useContent();
  const items = faq.items.filter(item => item.question && item.answer);
  if (!items.length) return null;
  return (
    <section className="site max-w-3xl py-16">
      <Text field="faq.heading" as="h2" className="text-2xl tracking-tight md:text-3xl" />
      <Accordion type="single" collapsible className="mt-6">
        {items.map((item, index) => (
          <AccordionItem key={item.question} value={`faq-${index}`}>
            <AccordionTrigger className="text-base">{item.question}</AccordionTrigger>
            <AccordionContent className="text-muted-foreground leading-relaxed whitespace-pre-line">{item.answer}</AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
    </section>
  );
}
